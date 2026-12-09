CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    weight_kg DECIMAL(5,2),
    height_cm DECIMAL(5,2),
    goal_type VARCHAR(100),
    fitness_level VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS achievements (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    achievement_key VARCHAR(50) NOT NULL,
    earned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, achievement_key)
);

CREATE TABLE IF NOT EXISTS user_activity_days (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_type VARCHAR(30) NOT NULL CHECK (activity_type IN ('login', 'meal', 'step_goal')),
    activity_date DATE NOT NULL DEFAULT CURRENT_DATE,
    PRIMARY KEY (user_id, activity_type, activity_date)
);

CREATE TABLE IF NOT EXISTS step_logs (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    logged_on DATE NOT NULL DEFAULT CURRENT_DATE,
    steps INT NOT NULL CHECK (steps >= 0),
    UNIQUE (user_id, logged_on)
);

CREATE TABLE IF NOT EXISTS water_logs (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_ml INT NOT NULL CHECK (amount_ml > 0),
    logged_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS weight_logs (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    weight_kg NUMERIC(5,2) NOT NULL CHECK (weight_kg > 0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS user_follows (
    follower_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    following_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, following_id),
    CHECK (follower_id <> following_id)
);

CREATE TABLE IF NOT EXISTS posts (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    contents TEXT NOT NULL,
    image_urls TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    video_urls TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE posts ADD COLUMN IF NOT EXISTS video_urls TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE IF NOT EXISTS goals (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    description TEXT,
    goal_type VARCHAR(100),
    equipment VARCHAR(100),
    fitness_level VARCHAR(50),
    target_weight DECIMAL(5,2),
    daily_steps INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS meals (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    meal_name VARCHAR(150) NOT NULL,
    meal_type VARCHAR(50) NOT NULL,
    calories INT NOT NULL,
    protein_g INT,
    carbs_g INT,
    fats_g INT,
    consumed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_water_logs_user_id ON water_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_weight_logs_user_recorded ON weight_logs (user_id, recorded_at, id);
CREATE INDEX IF NOT EXISTS idx_meals_user_id ON meals (user_id);

CREATE TABLE IF NOT EXISTS workout_plans (
    id SERIAL PRIMARY KEY,
    goal_type VARCHAR(100) NOT NULL,
    fitness_level VARCHAR(50) NOT NULL,
    workout_type VARCHAR(100) NOT NULL,
    duration_minutes INT NOT NULL,
    weekly_days VARCHAR(255),
    rest_days VARCHAR(255),
    notes TEXT
);

INSERT INTO workout_plans (goal_type, fitness_level, workout_type, duration_minutes, weekly_days, rest_days, notes)
VALUES
('weight loss', 'beginner', 'cardio', 30, 'Mon, Wed, Fri', 'Tue, Thu, Sat', 'Focus on brisk walks, cycling, and low-impact training.'),
('bigger arms', 'intermediate', 'strength', 45, 'Mon, Tue, Thu, Sat', 'Wed, Fri, Sun', 'Prioritize arms, shoulders, and compound lifts.'),
('lose belly fat', 'beginner', 'yoga', 25, 'Mon, Wed, Fri, Sun', 'Tue, Thu, Sat', 'Combine mobility with moderate cardio bursts.'),
('muscle gain', 'advanced', 'strength', 60, 'Mon, Tue, Thu, Fri', 'Wed, Sat, Sun', 'Focus on progressive overload and recovery.' );

CREATE TABLE IF NOT EXISTS workout_playlists (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(150) NOT NULL,
  playlist_url TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
