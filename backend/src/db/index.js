import postgres from "postgres";

let sql;

const connectDB = async () => {
  try {
    sql = postgres(process.env.DATABASE_URL, {
      ssl: 'require',
      max: 5,
      idle_timeout: 20, // Release idle connections in 20s so Neon scales to zero cleanly
      max_lifetime: 60 * 5,
      prepare: false // Required for Supabase/Neon pooler
    });

    // Skip heavy schema migrations if all latest tables & partial indexes already exist
    const [schemaCheck] = await sql`
      SELECT
        to_regclass('public.fcm_tokens') AS has_fcm,
        to_regclass('public.idx_messages_pending_delivered') AS has_perf_idx
    `;
    if (schemaCheck?.has_fcm && schemaCheck?.has_perf_idx) {
      console.log("✅ Database connected (schema up-to-date)");
      return;
    }

    // ===============================
    // USERS TABLE
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) NOT NULL UNIQUE,
        email VARCHAR(255) NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        avatar VARCHAR(255),
        avatar_public_id VARCHAR(255),
        refresh_token TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `;

    // Add refresh_token and profile/privacy columns if they don't exist (migrations)
    await sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'refresh_token'
        ) THEN
          ALTER TABLE users ADD COLUMN refresh_token TEXT;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'display_name'
        ) THEN
          ALTER TABLE users ADD COLUMN display_name VARCHAR(100);
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'bio'
        ) THEN
          ALTER TABLE users ADD COLUMN bio TEXT;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'phone'
        ) THEN
          ALTER TABLE users ADD COLUMN phone VARCHAR(30);
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'show_online_status'
        ) THEN
          ALTER TABLE users ADD COLUMN show_online_status BOOLEAN DEFAULT TRUE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'show_last_seen'
        ) THEN
          ALTER TABLE users ADD COLUMN show_last_seen BOOLEAN DEFAULT TRUE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'last_seen'
        ) THEN
          ALTER TABLE users ADD COLUMN last_seen TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'notification_preferences'
        ) THEN
          ALTER TABLE users ADD COLUMN notification_preferences JSONB DEFAULT '{"new_messages":true,"incoming_calls":true,"missed_calls":true,"group_messages":true,"message_preview":true,"sound":"chime","push_enabled":true}'::jsonb;
        END IF;
      END;
      $$;
    `;

    // ===============================
    // CHATS TABLE (1-1 CHAT)
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS chats (
        id SERIAL PRIMARY KEY,
        user1_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        user2_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `;

    // Prevent duplicate 1-1 chats
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS unique_chat_users
      ON chats (LEAST(user1_id, user2_id), GREATEST(user1_id, user2_id));
    `;

    // ===============================
    // MESSAGES TABLE
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        content TEXT NOT NULL,
        chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
        sender_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `;

    // Migrations for advanced 1-1 messaging features
    await sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'status'
        ) THEN
          ALTER TABLE messages ADD COLUMN status VARCHAR(20) DEFAULT 'sent';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'is_delivered'
        ) THEN
          ALTER TABLE messages ADD COLUMN is_delivered BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'is_edited'
        ) THEN
          ALTER TABLE messages ADD COLUMN is_edited BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'deleted_for'
        ) THEN
          ALTER TABLE messages ADD COLUMN deleted_for INTEGER[] DEFAULT '{}';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'deleted_for_everyone'
        ) THEN
          ALTER TABLE messages ADD COLUMN deleted_for_everyone BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'reply_to_id'
        ) THEN
          ALTER TABLE messages ADD COLUMN reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'is_forwarded'
        ) THEN
          ALTER TABLE messages ADD COLUMN is_forwarded BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'is_pinned'
        ) THEN
          ALTER TABLE messages ADD COLUMN is_pinned BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'pinned_by'
        ) THEN
          ALTER TABLE messages ADD COLUMN pinned_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'pinned_at'
        ) THEN
          ALTER TABLE messages ADD COLUMN pinned_at TIMESTAMP;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'messages' AND column_name = 'message_type'
        ) THEN
          ALTER TABLE messages ADD COLUMN message_type VARCHAR(20) DEFAULT 'text';
        END IF;
      END;
      $$;
    `;

    // ===============================
    // MESSAGE ATTACHMENTS TABLE
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS message_attachments (
        id SERIAL PRIMARY KEY,
        message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
        url TEXT NOT NULL,
        public_id VARCHAR(255),
        media_type VARCHAR(20) NOT NULL,
        mime_type VARCHAR(120),
        file_name VARCHAR(255),
        file_size BIGINT,
        duration_seconds REAL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_message_attachments_message_id ON message_attachments(message_id);
    `;

    // ===============================
    // CALL LOGS TABLE (VOICE & VIDEO HISTORY)
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS call_logs (
        id SERIAL PRIMARY KEY,
        chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
        caller_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        callee_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        call_type VARCHAR(10) NOT NULL DEFAULT 'video',
        status VARCHAR(20) NOT NULL DEFAULT 'missed',
        duration_seconds INTEGER DEFAULT 0,
        started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        ended_at TIMESTAMP
      );
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_call_logs_users ON call_logs(caller_id, callee_id, started_at DESC);
    `;

    // ===============================
    // MUTED CHATS TABLE
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS muted_chats (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
        muted_until TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, chat_id)
      );
    `;

    // ===============================
    // WEB PUSH SUBSCRIPTIONS & APP CONFIG
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS app_config (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL
      );
    `;

    // ===============================
    // FCM TOKENS (CAPACITOR NATIVE CALLS)
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS fcm_tokens (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        platform VARCHAR(20) DEFAULT 'android',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user_id ON fcm_tokens(user_id);
    `;

    // ===============================
    // MESSAGE REACTIONS TABLE
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS message_reactions (
        id SERIAL PRIMARY KEY,
        message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        emoji VARCHAR(32) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(message_id, user_id)
      );
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_message_reactions_message_id ON message_reactions(message_id);
    `;
    // ===============================
    // CHAT REQUESTS TABLE
    // ===============================
    await sql`
      CREATE TABLE IF NOT EXISTS chat_requests (
        id SERIAL PRIMARY KEY,
        sender_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        receiver_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(20) DEFAULT 'pending', 
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );`;

    // ===============================
    // INDEXES FOR PERFORMANCE
    // ===============================
    await sql`
      CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON messages(chat_id);
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_chats_user1_id ON chats(user1_id);
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_chats_user2_id ON chats(user2_id);
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at DESC);
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_messages_unread
      ON messages(chat_id, sender_id)
      WHERE COALESCE(is_read, FALSE) = FALSE;
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_messages_pending_delivered
      ON messages(chat_id, sender_id)
      WHERE COALESCE(is_delivered, FALSE) = FALSE;
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_muted_chats_user_chat ON muted_chats(user_id, chat_id);
    `;

    // ===============================
    // AUTO UPDATE updated_at TRIGGER
    // ===============================

    await sql`
      CREATE OR REPLACE FUNCTION update_updated_at_column()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = NOW();
        RETURN NEW;
      END;
      $$ language 'plpgsql';
    `;

    await sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgname = 'update_users_updated_at'
        ) THEN
          CREATE TRIGGER update_users_updated_at
          BEFORE UPDATE ON users
          FOR EACH ROW
          EXECUTE FUNCTION update_updated_at_column();
        END IF;
      END;
      $$;
    `;

    await sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgname = 'update_chats_updated_at'
        ) THEN
          CREATE TRIGGER update_chats_updated_at
          BEFORE UPDATE ON chats
          FOR EACH ROW
          EXECUTE FUNCTION update_updated_at_column();
        END IF;
      END;
      $$;
    `;

    await sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgname = 'update_messages_updated_at'
        ) THEN
          CREATE TRIGGER update_messages_updated_at
          BEFORE UPDATE ON messages
          FOR EACH ROW
          EXECUTE FUNCTION update_updated_at_column();
        END IF;
      END;
      $$;
    `;

    console.log("✅ Database connected and initialized successfully");
  } catch (error) {
    console.error("❌ Database connection error:", error);
    throw error;
  }
};

export { connectDB, sql };

