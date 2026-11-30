// Configures Express, PostgreSQL, authentication, and media upload routes
const express = require('express');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const dotenv = require('dotenv');
const multer = require('multer');
const { Pool } = require('pg');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const projectRoot = __dirname;
const uploadDirectory = path.join(projectRoot, 'public', 'uploads');
const privatePhotoDirectory = path.join(projectRoot, 'storage', 'private-photos');
const sessionCookieName = 'wellness-session';
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/digital_health_app',
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// Configure file upload handling for community posts and media files
const postUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 5, fields: 2, fieldSize: 15000 },
  fileFilter: (req, file, callback) => {
    const supportedTypes = [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'video/mp4',
      'video/webm',
    ];
    if (!supportedTypes.includes(file.mimetype)) {
      callback(new Error('Photos must be JPEG, PNG, GIF, or WebP. Videos must be MP4 or WebM.'));
      return;
    }
    callback(null, true);
  },
});

function getImageFormat(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (buffer.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/)) {
    return { extension: 'gif', contentType: 'image/gif' };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  return null;
}

function getPostMediaFormat(file) {
  const imageFormat = getImageFormat(file.buffer);
  if (imageFormat) {
    const contentType = imageFormat.contentType;
    return file.mimetype === contentType
      ? { ...imageFormat, contentType, kind: 'image' }
      : null;
  }

  if (file.mimetype === 'video/mp4' && file.buffer.length >= 12 &&
      file.buffer.toString('ascii', 4, 8) === 'ftyp') {
    return { extension: 'mp4', contentType: 'video/mp4', kind: 'video' };
  }
  if (file.mimetype === 'video/webm' &&
      file.buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    return { extension: 'webm', contentType: 'video/webm', kind: 'video' };
  }
  return null;
}

async function migrateExistingPostPhotos() {
  const result = await pool.query('SELECT id, user_id, image_urls FROM posts WHERE cardinality(image_urls) > 0');
  const legacyPhotoPattern = /^\/(?:uploads|api\/post-photos)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|gif|webp))$/i;

  for (const post of result.rows) {
    const imageUrls = [...post.image_urls];
    const movedFiles = [];
    let updated = false;
    const userPostDirectory = path.join(privatePhotoDirectory, String(post.user_id), 'posts');

    try {
      for (let index = 0; index < imageUrls.length; index += 1) {
        const match = legacyPhotoPattern.exec(imageUrls[index]);
        if (!match) continue;

        const filename = match[1];
        const sourcePath = imageUrls[index].startsWith('/uploads/')
          ? path.join(uploadDirectory, filename)
          : null;
        const destinationPath = path.join(userPostDirectory, filename);
        try {
          await fs.access(destinationPath);
          imageUrls[index] = `/api/post-media/${filename}`;
          updated = true;
          continue;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }

        if (!sourcePath) continue;
        try {
          await fs.access(sourcePath);
        } catch (error) {
          if (error.code === 'ENOENT') continue;
          throw error;
        }

        await fs.mkdir(userPostDirectory, { recursive: true });
        await fs.rename(sourcePath, destinationPath);
        movedFiles.push({ sourcePath, destinationPath });
        imageUrls[index] = `/api/post-media/${filename}`;
        updated = true;
      }

      if (updated) {
        await pool.query('UPDATE posts SET image_urls = $1 WHERE id = $2', [imageUrls, post.id]);
      }
    } catch (error) {
      await Promise.all(movedFiles.map(({ sourcePath, destinationPath }) => fs.rename(destinationPath, sourcePath)
        .catch((rollbackError) => {
          console.error(`Unable to restore legacy community photo ${sourcePath}:`, rollbackError.message);
        })));
      throw error;
    }
  }
}

app.use('/uploads', (req, res) => res.status(404).json({ message: 'Photo not found.' }));
app.use(express.json());
app.use(express.static(path.join(projectRoot, 'public')));

// Set up database tables and seed workout plans 
async function initializeDatabase() {
  try {
    await pool.query(`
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

      CREATE INDEX IF NOT EXISTS idx_water_logs_user_id ON water_logs (user_id);
      CREATE INDEX IF NOT EXISTS idx_weight_logs_user_recorded ON weight_logs (user_id, recorded_at, id);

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
    `);

    await pool.query(
      `INSERT INTO user_activity_days (user_id, activity_type, activity_date)
       SELECT DISTINCT user_id, 'meal', consumed_at::date
       FROM meals
       ON CONFLICT DO NOTHING`
    );

    const planCheck = await pool.query('SELECT COUNT(*) AS total FROM workout_plans;');
    if (Number(planCheck.rows[0].total) === 0) {
      await pool.query(`
        INSERT INTO workout_plans (goal_type, fitness_level, workout_type, duration_minutes, weekly_days, rest_days, notes)
        VALUES
          ('weight loss', 'beginner', 'cardio', 30, 'Mon, Wed, Fri', 'Tue, Thu, Sat', 'Focus on brisk walks, cycling, and low-impact training.'),
          ('bigger arms', 'intermediate', 'strength', 45, 'Mon, Tue, Thu, Sat', 'Wed, Fri, Sun', 'Prioritize arms, shoulders, and compound lifts.'),
          ('lose belly fat', 'beginner', 'yoga', 25, 'Mon, Wed, Fri, Sun', 'Tue, Thu, Sat', 'Combine mobility with moderate cardio bursts.'),
          ('muscle gain', 'advanced', 'strength', 60, 'Mon, Tue, Thu, Fri', 'Wed, Sat, Sun', 'Focus on progressive overload and recovery.');
      `);
    }

    await migrateExistingPostPhotos();
    console.log('Database initialized successfully.');
  } catch (error) {
    throw error;
  }
}

// Start the server and initialize the database
const hashSessionToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const getSessionToken = (req) => {
  const cookiePrefix = `${sessionCookieName}=`;
  const cookie = (req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookiePrefix));
  return cookie ? cookie.slice(cookiePrefix.length) : null;
};

const setSessionCookie = (res, token, maxAgeSeconds) => {
  const secureAttribute = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${sessionCookieName}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secureAttribute}`
  );
};

// New user sessions creation with secure token generated
const createUserSession = async (userId, res) => {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + sessionLifetimeMs);
  await pool.query(
    'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [hashSessionToken(token), userId, expiresAt]
  );
  setSessionCookie(res, token, Math.floor(sessionLifetimeMs / 1000));
};

const requireAuthenticatedUser = async (req, res, next) => {
  const token = getSessionToken(req);
  if (!token) {
    return res.status(401).json({ message: 'Please log in to continue.' });
  }

  try {
    const result = await pool.query(
      `SELECT users.id, users.name
       FROM user_sessions
       JOIN users ON users.id = user_sessions.user_id
       WHERE user_sessions.token_hash = $1 AND user_sessions.expires_at > NOW()`,
      [hashSessionToken(token)]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'Your session has expired. Please log in again.' });
    }

    req.authenticatedUser = result.rows[0];
    next();
  } catch (error) {
    console.error('Unable to verify user session:', error);
    res.status(500).json({ message: 'Unable to verify your session.' });
  }
};

// Achievement catalog mainbase. Badge metadata can be further expanded w/o changing the database table
const achievementCatalog = {
  account_created: { name: 'Wellness Starter', description: 'Created your account.', icon: '🌱' },
  profile_visited: { name: 'Getting to Know You', description: 'Opened your profile page.', icon: '👤' },
  community_visited: { name: 'Community Member', description: 'Opened the community tab.', icon: '🤝' },
  first_goal: { name: 'Goal Setter', description: 'Saved your first wellness goal.', icon: '🎯' },
  first_meal: { name: 'Nutrition Logger', description: 'Logged your first meal.', icon: '🥗' },
  first_post: { name: 'Conversation Starter', description: 'Shared your first community post.', icon: '💬' },
  daily_visit: { name: 'Daily Visitor', description: 'Visited WellnessFlow today.', icon: '📅' },
  first_step_goal: { name: 'Step Goal Achieved', description: 'Met your daily step target.', icon: '👟' },
  login_streak_3: { name: '3-Day Sign-in Streak', description: 'Signed in on 3 consecutive days.', icon: '📆' },
  login_streak_7: { name: '7-Day Sign-in Streak', description: 'Signed in on 7 consecutive days.', icon: '🗓️' },
  meal_streak_3: { name: '3-Day Meal Logging Streak', description: 'Logged a meal on 3 consecutive days.', icon: '🥗' },
  meal_streak_7: { name: '7-Day Meal Logging Streak', description: 'Logged a meal on 7 consecutive days.', icon: '🍽️' },
  step_goal_streak_3: { name: '3-Day Step Goal Streak', description: 'Met your daily step target 3 days in a row.', icon: '🚶' },
  step_goal_streak_7: { name: '7-Day Step Goal Streak', description: 'Met your daily step target 7 days in a row.', icon: '🏃' },
};

const parseWeightLossMilestone = (achievementKey) => {
  const match = /^weight_lost_(\d+)$/.exec(achievementKey);
  if (!match) return null;

  const pounds = Number(match[1]);
  return pounds === 10 || (pounds >= 25 && (pounds - 25) % 25 === 0) ? pounds : null;
};

const getAchievementDefinition = (achievementKey) => {
  const pounds = parseWeightLossMilestone(achievementKey);
  if (pounds !== null) {
    return {
      name: `${pounds} lb Lost`,
      description: `Lost ${pounds} pounds compared with your first weight check-in.`,
      icon: '⚖️',
    };
  }
  return achievementCatalog[achievementKey] || null;
};

const getNextWeightLossMilestone = (earnedMilestones) => {
  const highestEarned = Math.max(0, ...earnedMilestones);
  if (highestEarned < 10) return 10;
  if (highestEarned === 10) return 25;
  return highestEarned + 25;
};

const getWeightLossMilestonesReached = (weightLossLbs) => {
  if (weightLossLbs < 10) return [];
  const milestones = [10];
  for (let pounds = 25; pounds <= weightLossLbs; pounds += 25) {
    milestones.push(pounds);
  }
  return milestones;
};

const getWeightSummary = async (userId) => {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS weight_checkins,
            (SELECT weight_kg FROM weight_logs WHERE user_id = $1 ORDER BY recorded_at, id LIMIT 1) AS first_weight_kg,
            (SELECT weight_kg FROM weight_logs WHERE user_id = $1 ORDER BY recorded_at DESC, id DESC LIMIT 1) AS latest_weight_kg
     FROM weight_logs
     WHERE user_id = $1`,
    [userId]
  );
  const summary = result.rows[0];
  const weightChangeLbs = summary.weight_checkins < 2
    ? null
    : Math.round(
      (Number(summary.first_weight_kg) - Number(summary.latest_weight_kg)) * 2.20462262185 * 100
    ) / 100;

  return { weight_checkins: summary.weight_checkins, weight_change_lbs: weightChangeLbs };
};

const unlockAchievement = async (userId, achievementKey) => {
  const badge = getAchievementDefinition(achievementKey);
  if (!badge) return null;

  const result = await pool.query(
    `INSERT INTO achievements (user_id, achievement_key)
     VALUES ($1, $2)
     ON CONFLICT (user_id, achievement_key) DO NOTHING
     RETURNING achievement_key, earned_at`,
    [userId, achievementKey]
  );

  if (result.rows.length === 0) return null;
  return { ...badge, key: achievementKey, earned_at: result.rows[0].earned_at };
};

const getCurrentStreak = async (userId, activityType) => {
  const result = await pool.query(
    `SELECT activity_date::text AS activity_date, CURRENT_DATE::text AS today
     FROM user_activity_days
     WHERE user_id = $1 AND activity_type = $2
     ORDER BY activity_date DESC`,
    [userId, activityType]
  );
  if (result.rows.length === 0) return 0;

  const today = result.rows[0].today;
  const yesterdayDate = new Date(`${today}T00:00:00.000Z`);
  yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
  const yesterday = yesterdayDate.toISOString().slice(0, 10);
  let expectedDate = result.rows[0].activity_date;
  if (expectedDate !== today && expectedDate !== yesterday) return 0;

  let streak = 0;
  for (const row of result.rows) {
    if (row.activity_date !== expectedDate) break;
    streak += 1;
    const previousDate = new Date(`${expectedDate}T00:00:00.000Z`);
    previousDate.setUTCDate(previousDate.getUTCDate() - 1);
    expectedDate = previousDate.toISOString().slice(0, 10);
  }
  return streak;
};

const recordActivityDay = async (userId, activityType) => {
  await pool.query(
    `INSERT INTO user_activity_days (user_id, activity_type, activity_date)
     VALUES ($1, $2, CURRENT_DATE)
     ON CONFLICT DO NOTHING`,
    [userId, activityType]
  );

  const currentStreak = await getCurrentStreak(userId, activityType);
  const unlocked = [];
  const achievementPrefix = {
    login: 'login_streak',
    meal: 'meal_streak',
    step_goal: 'step_goal_streak',
  }[activityType];

  for (const milestone of [3, 7]) {
    if (currentStreak < milestone) continue;
    const achievement = await unlockAchievement(userId, `${achievementPrefix}_${milestone}`);
    if (achievement) unlocked.push(achievement);
  }

  return { currentStreak, unlocked };
};

app.get('/api/achievements', requireAuthenticatedUser, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT achievement_key, earned_at
       FROM achievements
       WHERE user_id = $1
       ORDER BY earned_at DESC`,
      [req.authenticatedUser.id]
    );

    const earnedKeys = new Set(result.rows.map((achievement) => achievement.achievement_key));
    const [loginStreak, mealStreak, stepGoalStreak, weightSummary] = await Promise.all([
      getCurrentStreak(req.authenticatedUser.id, 'login'),
      getCurrentStreak(req.authenticatedUser.id, 'meal'),
      getCurrentStreak(req.authenticatedUser.id, 'step_goal'),
      getWeightSummary(req.authenticatedUser.id),
    ]);
    const achievements = Object.entries(achievementCatalog).map(([key, badge]) => ({
      ...badge,
      key,
      earned: earnedKeys.has(key),
      earned_at: result.rows.find((achievement) => achievement.achievement_key === key)?.earned_at || null,
    }));
    const earnedWeightMilestones = [...earnedKeys]
      .map(parseWeightLossMilestone)
      .filter((pounds) => pounds !== null);
    const weightMilestones = new Set([
      ...earnedWeightMilestones,
      getNextWeightLossMilestone(earnedWeightMilestones),
    ]);
    const weightAchievements = [...weightMilestones]
      .sort((left, right) => left - right)
      .map((pounds) => {
        const key = `weight_lost_${pounds}`;
        const badge = getAchievementDefinition(key);
        const earnedRecord = result.rows.find((achievement) => achievement.achievement_key === key);
        return {
          ...badge,
          key,
          earned: earnedKeys.has(key),
          earned_at: earnedRecord?.earned_at || null,
        };
      });

    res.json({
      achievements: [...achievements, ...weightAchievements],
      earnedCount: earnedKeys.size,
      streaks: { login: loginStreak, meal: mealStreak, step_goal: stepGoalStreak },
    });
  } catch (error) {
    console.error('Unable to load achievements:', error.message);
    res.status(500).json({ message: 'Unable to load achievements.' });
  }
});

app.get('/api/stats/me', requireAuthenticatedUser, async (req, res) => {
  try {
    const [result, weightSummary] = await Promise.all([
      pool.query(
      `SELECT
         (SELECT COALESCE(SUM(steps), 0)::text FROM step_logs WHERE user_id = $1) AS total_steps,
         (SELECT COUNT(*)::int FROM meals WHERE user_id = $1) AS meals_logged,
         (SELECT COALESCE(SUM(amount_ml), 0)::text FROM water_logs WHERE user_id = $1) AS total_water_ml`,
        [req.authenticatedUser.id]
      ),
      getWeightSummary(req.authenticatedUser.id),
    ]);
    const stats = result.rows[0];

    res.set('Cache-Control', 'private, no-store');
    res.json({
      total_steps: Number(stats.total_steps),
      meals_logged: stats.meals_logged,
      water_liters: Number(stats.total_water_ml) / 1000,
      weight_checkins: weightSummary.weight_checkins,
      weight_change_lbs: weightSummary.weight_change_lbs,
    });
  } catch (error) {
    console.error('Unable to load user stats:', error.message);
    res.status(500).json({ message: 'Unable to load your stats.' });
  }
});

app.post('/api/water', requireAuthenticatedUser, async (req, res) => {
  const amountLiters = req.body.amount_liters;
  if (typeof amountLiters !== 'number' || !Number.isFinite(amountLiters) ||
      amountLiters <= 0 || amountLiters > 20) {
    return res.status(400).json({ message: 'Enter a water amount greater than 0 and no more than 20 liters.' });
  }

  const amountMl = Math.round(amountLiters * 1000);
  if (amountMl <= 0) {
    return res.status(400).json({ message: 'Water amount must be at least 1 milliliter.' });
  }

  try {
    const result = await pool.query(
      'INSERT INTO water_logs (user_id, amount_ml) VALUES ($1, $2) RETURNING id, amount_ml, logged_at',
      [req.authenticatedUser.id, amountMl]
    );
    res.status(201).json({
      message: 'Water entry saved.',
      water: { ...result.rows[0], amount_liters: amountMl / 1000 },
    });
  } catch (error) {
    console.error('Unable to save water entry:', error.message);
    res.status(500).json({ message: 'Unable to save your water entry.' });
  }
});

app.post('/api/weight', requireAuthenticatedUser, async (req, res) => {
  const weightLbs = req.body.weight_lbs;
  if (typeof weightLbs !== 'number' || !Number.isFinite(weightLbs) || weightLbs < 1 || weightLbs > 1100) {
    return res.status(400).json({ message: 'Enter a weight between 1 and 1,100 lb.' });
  }

  try {
    const weightKg = weightLbs / 2.20462262185;
    const result = await pool.query(
      'INSERT INTO weight_logs (user_id, weight_kg) VALUES ($1, $2) RETURNING id, weight_kg, recorded_at',
      [req.authenticatedUser.id, weightKg]
    );
    const weightSummary = await getWeightSummary(req.authenticatedUser.id);
    const newlyEarned = [];
    for (const pounds of getWeightLossMilestonesReached(weightSummary.weight_change_lbs || 0)) {
      const achievement = await unlockAchievement(req.authenticatedUser.id, `weight_lost_${pounds}`);
      if (achievement) newlyEarned.push(achievement);
    }

    res.status(201).json({
      message: 'Weight check-in saved.',
      check_in: {
        id: result.rows[0].id,
        weight_lbs: weightLbs,
        recorded_at: result.rows[0].recorded_at,
      },
      weight_change_lbs: weightSummary.weight_change_lbs,
      newly_earned: newlyEarned,
    });
  } catch (error) {
    console.error('Unable to save weight check-in:', error.message);
    res.status(500).json({ message: 'Unable to save your weight check-in.' });
  }
});

app.post('/api/achievements/unlock', requireAuthenticatedUser, async (req, res) => {
  const achievementKey = typeof req.body.key === 'string' ? req.body.key.trim() : '';

  if (!achievementCatalog[achievementKey]) {
    return res.status(400).json({ message: 'That achievement is not available.' });
  }

  try {
    const newlyEarned = await unlockAchievement(req.authenticatedUser.id, achievementKey);
    res.json({
      message: newlyEarned ? 'Achievement unlocked!' : 'Achievement already earned.',
      achievement: newlyEarned,
    });
  } catch (error) {
    console.error('Unable to unlock achievement:', error.message);
    res.status(500).json({ message: 'Unable to unlock achievement.' });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS current_time');
    res.json({ status: 'ok', database: 'connected', time: result.rows[0].current_time });
  } catch (error) {
    res.json({ status: 'ok', database: 'offline', message: 'PostgreSQL is not connected yet.' });
  }
});

// Main app and login pages
app.get('/', (req, res) => {
  res.sendFile(path.join(projectRoot, 'public', 'index.html'));
});

app.get('/login', (req, res) => {
  res.sendFile(path.join(projectRoot, 'public', 'login.html'));
});

app.get('/api/users', requireAuthenticatedUser, async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';

  try {
    const result = await pool.query(
      `SELECT users.id, users.name,
              EXISTS (
                SELECT 1
                FROM user_follows
                WHERE follower_id = $1 AND following_id = users.id
              ) AS is_following,
              (SELECT COUNT(*)::int FROM user_follows WHERE following_id = users.id) AS follower_count
       FROM users
       WHERE users.id <> $1 AND users.name ILIKE '%' || $2 || '%'
       ORDER BY LOWER(users.name), users.id
       LIMIT 50`,
      [req.authenticatedUser.id, search]
    );
    res.set('Cache-Control', 'private, no-store');
    res.json(result.rows);
  } catch (error) {
    console.error('Unable to load community users:', error.message);
    res.status(500).json({ message: 'Unable to load community users.' });
  }
});

app.get('/api/users/me/follows', requireAuthenticatedUser, async (req, res) => {
  try {
    const [following, followers] = await Promise.all([
      pool.query(
        `SELECT users.id, users.name
         FROM user_follows
         JOIN users ON users.id = user_follows.following_id
         WHERE user_follows.follower_id = $1
         ORDER BY LOWER(users.name), users.id`,
        [req.authenticatedUser.id]
      ),
      pool.query(
        `SELECT users.id, users.name
         FROM user_follows
         JOIN users ON users.id = user_follows.follower_id
         WHERE user_follows.following_id = $1
         ORDER BY LOWER(users.name), users.id`,
        [req.authenticatedUser.id]
      ),
    ]);

    res.set('Cache-Control', 'private, no-store');
    res.json({ following: following.rows, followers: followers.rows });
  } catch (error) {
    console.error('Unable to load user connections:', error.message);
    res.status(500).json({ message: 'Unable to load your followers and following.' });
  }
});

app.post('/api/users/:userId/follow', requireAuthenticatedUser, async (req, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ message: 'Choose a valid user to follow.' });
  }
  if (targetUserId === req.authenticatedUser.id) {
    return res.status(400).json({ message: 'You cannot follow yourself.' });
  }

  try {
    const user = await pool.query('SELECT id FROM users WHERE id = $1', [targetUserId]);
    if (user.rows.length === 0) {
      return res.status(404).json({ message: 'User not found.' });
    }

    await pool.query(
      'INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [req.authenticatedUser.id, targetUserId]
    );
    res.status(201).json({ message: 'You are now following this user.' });
  } catch (error) {
    console.error('Unable to follow user:', error.message);
    res.status(500).json({ message: 'Unable to follow this user.' });
  }
});

app.delete('/api/users/:userId/follow', requireAuthenticatedUser, async (req, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ message: 'Choose a valid user to unfollow.' });
  }

  try {
    await pool.query(
      'DELETE FROM user_follows WHERE follower_id = $1 AND following_id = $2',
      [req.authenticatedUser.id, targetUserId]
    );
    res.json({ message: 'You have unfollowed this user.' });
  } catch (error) {
    console.error('Unable to unfollow user:', error.message);
    res.status(500).json({ message: 'Unable to unfollow this user.' });
  }
});

// Community feed routes: fetch posts, manage media, and share updates.
app.get('/api/posts', requireAuthenticatedUser, async (req, res) => {
  const feed = typeof req.query.feed === 'string' ? req.query.feed : 'recent';
  if (!['recent', 'mine', 'recommended', 'friends'].includes(feed)) {
    return res.status(400).json({ message: 'Choose a valid post feed.' });
  }

  try {
    const postFields = `
      SELECT posts.id, posts.user_id, posts.title, posts.contents, posts.image_urls, posts.video_urls, posts.created_at,
             users.name AS author,
             EXISTS (
               SELECT 1
               FROM user_follows
               WHERE follower_id = $1 AND following_id = posts.user_id
             ) AS is_following
      FROM posts
      JOIN users ON users.id = posts.user_id
    `;
    let result;

    if (feed === 'mine') {
      result = await pool.query(
        `${postFields}
         WHERE posts.user_id = $1
         ORDER BY posts.created_at DESC, posts.id DESC
         LIMIT 100;`,
        [req.authenticatedUser.id]
      );
    } else if (feed === 'recommended') {
      result = await pool.query(`
        WITH recent_goals AS (
          SELECT DISTINCT ON (user_id) user_id, goal_type, fitness_level
          FROM goals
          WHERE goal_type IS NOT NULL OR fitness_level IS NOT NULL
          ORDER BY user_id, created_at DESC, id DESC
        ),
        user_preferences AS (
          SELECT
            users.id,
            COALESCE(NULLIF(BTRIM(users.goal_type), ''), NULLIF(BTRIM(recent_goals.goal_type), '')) AS goal_type,
            COALESCE(NULLIF(BTRIM(users.fitness_level), ''), NULLIF(BTRIM(recent_goals.fitness_level), '')) AS fitness_level
          FROM users
          LEFT JOIN recent_goals ON recent_goals.user_id = users.id
        )
        SELECT posts.id, posts.user_id, posts.title, posts.contents, posts.image_urls, posts.video_urls, posts.created_at,
               users.name AS author,
               (CASE WHEN viewer.goal_type IS NOT NULL
                           AND LOWER(BTRIM(author_preferences.goal_type)) = LOWER(BTRIM(viewer.goal_type)) THEN 1 ELSE 0 END
                + CASE WHEN viewer.fitness_level IS NOT NULL
                            AND LOWER(BTRIM(author_preferences.fitness_level)) = LOWER(BTRIM(viewer.fitness_level)) THEN 1 ELSE 0 END
               ) AS recommendation_score
        FROM posts
        JOIN users ON users.id = posts.user_id
        JOIN user_preferences AS author_preferences ON author_preferences.id = posts.user_id
        CROSS JOIN user_preferences AS viewer
        WHERE posts.user_id <> $1
          AND viewer.id = $1
          AND (
            (viewer.goal_type IS NOT NULL
             AND LOWER(BTRIM(author_preferences.goal_type)) = LOWER(BTRIM(viewer.goal_type)))
            OR
            (viewer.fitness_level IS NOT NULL
             AND LOWER(BTRIM(author_preferences.fitness_level)) = LOWER(BTRIM(viewer.fitness_level)))
          )
        ORDER BY recommendation_score DESC, posts.created_at DESC, posts.id DESC
        LIMIT 100;
      `, [req.authenticatedUser.id]);
    } else if (feed === 'friends') {
      result = await pool.query(
        `${postFields}
         JOIN user_follows ON user_follows.following_id = posts.user_id
         WHERE user_follows.follower_id = $1
         ORDER BY posts.created_at DESC, posts.id DESC
         LIMIT 100;`,
        [req.authenticatedUser.id]
      );
    } else {
      result = await pool.query(
        `${postFields}
         ORDER BY posts.created_at DESC, posts.id DESC
         LIMIT 100;`,
        [req.authenticatedUser.id]
      );
    }

    res.set('Cache-Control', 'private, no-store');
    res.json(result.rows.map((post) => ({
      ...post,
      image_urls: post.image_urls.filter((mediaUrl) => mediaUrl.startsWith('/api/post-media/')),
      video_urls: post.video_urls.filter((mediaUrl) => mediaUrl.startsWith('/api/post-media/')),
    })));
  } catch (error) {
    console.error('Unable to load posts:', error.message);
    res.status(500).json({ message: 'Unable to load posts.' });
  }
});

// User authentication and account creation routes
app.post('/api/logout', async (req, res) => {
  const token = getSessionToken(req);
  try {
    if (token) {
      await pool.query('DELETE FROM user_sessions WHERE token_hash = $1', [hashSessionToken(token)]);
    }
    setSessionCookie(res, '', 0);
    res.json({ message: 'Logged out successfully.' });
  } catch (error) {
    console.error('Unable to end user session:', error.message);
    res.status(500).json({ message: 'Unable to log out. Please try again.' });
  }
});

app.get('/api/post-media/:filename', requireAuthenticatedUser, async (req, res, next) => {
  const { filename } = req.params;
  const filenamePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|gif|webp|mp4|webm)$/i;
  const match = filenamePattern.exec(filename);
  if (!match) {
    return res.status(404).json({ message: 'Media not found.' });
  }

  const mediaUrl = `/api/post-media/${filename}`;
  try {
    const result = await pool.query(
      `SELECT user_id
       FROM posts
       WHERE image_urls @> ARRAY[$1]::TEXT[] OR video_urls @> ARRAY[$1]::TEXT[]
       LIMIT 1`,
      [mediaUrl]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Media not found.' });
    }

    const filePath = path.join(
      privatePhotoDirectory,
      String(result.rows[0].user_id),
      'posts',
      filename
    );
    const contentType = {
      jpg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      mp4: 'video/mp4',
      webm: 'video/webm',
    }[match[1].toLowerCase()];
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.type(contentType).sendFile(filePath, (error) => {
      if (!error) return;
      if (error.code === 'ENOENT') {
        if (!res.headersSent) res.status(404).json({ message: 'The media file is unavailable.' });
        return;
      }
      if (res.headersSent) {
        next(error);
        return;
      }
      console.error('Unable to read private community media:', error.message);
      res.status(500).json({ message: 'Unable to load the media.' });
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ message: 'The media file is unavailable.' });
    }
    console.error('Unable to locate private community media:', error.message);
    res.status(500).json({ message: 'Unable to load the media.' });
  }
});

app.post('/api/posts', requireAuthenticatedUser, (req, res, next) => {
  postUpload.array('media', 5)(req, res, (error) => {
    if (error) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Each video must be 25 MB or smaller; photos must be 5 MB or smaller.'
        : error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE'
          ? 'You can attach up to 4 photos and 1 video.'
          : error.message;
      return res.status(400).json({ message });
    }
    next();
  });
}, async (req, res) => {
  const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
  const contents = typeof req.body.contents === 'string' ? req.body.contents.trim() : '';
  const userId = req.authenticatedUser.id;

  if (!title || title.length > 150 || !contents || contents.length > 10000) {
    return res.status(400).json({ message: 'A valid title and post (up to 10,000 characters) are required.' });
  }

  const media = (req.files || []).map((file) => ({
    file,
    format: getPostMediaFormat(file),
  }));
  if (media.some((item) => !item.format)) {
    return res.status(400).json({ message: 'One or more files are not valid supported photos or videos.' });
  }
  if (media.filter((item) => item.format.kind === 'image' && item.file.size > 5 * 1024 * 1024).length > 0) {
    return res.status(400).json({ message: 'Each photo must be 5 MB or smaller.' });
  }
  if (media.filter((item) => item.format.kind === 'image').length > 4 ||
      media.filter((item) => item.format.kind === 'video').length > 1) {
    return res.status(400).json({ message: 'You can attach up to 4 photos and 1 video.' });
  }

  let client;
  let transactionStarted = false;
  const savedPaths = [];
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const postResult = await client.query(
      `INSERT INTO posts (user_id, title, contents)
       VALUES ($1, $2, $3)
       RETURNING id;`,
      [userId, title, contents]
    );

    const imageUrls = [];
    const videoUrls = [];
    const userPostDirectory = path.join(privatePhotoDirectory, String(userId), 'posts');
    if (media.length > 0) {
      await fs.mkdir(userPostDirectory, { recursive: true });
    }
    for (const item of media) {
      const filename = `${crypto.randomUUID()}.${item.format.extension}`;
      const filePath = path.join(userPostDirectory, filename);
      await fs.writeFile(filePath, item.file.buffer, { flag: 'wx' });
      savedPaths.push(filePath);
      const mediaUrl = `/api/post-media/${filename}`;
      (item.format.kind === 'image' ? imageUrls : videoUrls).push(mediaUrl);
    }

    const result = await client.query(
      `UPDATE posts
       SET image_urls = $1, video_urls = $2
       WHERE id = $3
       RETURNING id, user_id, title, contents, image_urls, video_urls, created_at;`,
      [imageUrls, videoUrls, postResult.rows[0].id]
    );
    await client.query('COMMIT');
    transactionStarted = false;
    await unlockAchievement(userId, 'first_post');

    res.status(201).json({
      message: 'Post created successfully.',
      post: { ...result.rows[0], user_id: userId, author: req.authenticatedUser.name },
    });
  } catch (error) {
    if (client && transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Unable to roll back post creation:', rollbackError.message);
      }
    }
    await Promise.all(savedPaths.map((filePath) => fs.unlink(filePath).catch((cleanupError) => {
      console.error(`Unable to remove uploaded file ${filePath}:`, cleanupError.message);
    })));
    console.error('Unable to create post:', error.message);
    res.status(500).json({ message: 'Unable to create post. Please try again.' });
  } finally {
    client?.release();
  }
});

// Fetch posts, manage media, and share updates in the community feed
app.put('/api/posts/:postId', requireAuthenticatedUser, async (req, res) => {
  const postId = Number(req.params.postId);
  const userId = req.authenticatedUser.id;
  const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
  const contents = typeof req.body.contents === 'string' ? req.body.contents.trim() : '';

  if (!Number.isInteger(postId) || postId < 1 ||
      !title || title.length > 150 || !contents || contents.length > 10000) {
    return res.status(400).json({ message: 'A valid post ID, title, and post text are required.' });
  }

  try {
    const result = await pool.query(
      `UPDATE posts
       SET title = $1, contents = $2
       WHERE id = $3 AND user_id = $4
       RETURNING id, user_id, title, contents, image_urls, video_urls, created_at;`,
      [title, contents, postId, userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Post not found.' });
    }

    res.json({ message: 'Post updated successfully.', post: result.rows[0] });
  } catch (error) {
    console.error('Unable to update post:', error.message);
    res.status(500).json({ message: 'Unable to update post.' });
  }
});

app.delete('/api/posts/:postId', requireAuthenticatedUser, async (req, res) => {
  const postId = Number(req.params.postId);
  const userId = req.authenticatedUser.id;
  if (!Number.isInteger(postId) || postId < 1) {
    return res.status(400).json({ message: 'A valid post is required.' });
  }

  try {
    const result = await pool.query(
      'DELETE FROM posts WHERE id = $1 AND user_id = $2 RETURNING image_urls, video_urls;',
      [postId, userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Post not found.' });
    }

    const filenamePattern = /^\/api\/post-media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|gif|webp|mp4|webm))$/i;
    let cleanupFailed = false;
    const mediaUrls = [...result.rows[0].image_urls, ...result.rows[0].video_urls];
    for (const mediaUrl of mediaUrls) {
      const match = filenamePattern.exec(mediaUrl);
      if (!match) continue;

      const stillReferenced = await pool.query(
        'SELECT 1 FROM posts WHERE image_urls @> ARRAY[$1]::TEXT[] OR video_urls @> ARRAY[$1]::TEXT[] LIMIT 1',
        [mediaUrl]
      );
      if (stillReferenced.rows.length > 0) continue;

      const filePath = path.join(privatePhotoDirectory, String(userId), 'posts', match[1]);
      try {
        await fs.unlink(filePath);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        console.error(`Unable to remove community media ${filePath}:`, error.message);
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) {
      return res.status(500).json({ message: 'Post deleted, but one or more media files could not be removed.' });
    }

    res.json({ message: 'Post deleted successfully.' });
  } catch (error) {
    console.error('Unable to delete post:', error.message);
    res.status(500).json({ message: 'Unable to delete post.' });
  }
});

// User authentication and account creation routes
app.post('/api/users', async (req, res) => {
  const { name, email, password, weight_kg, height_cm, goal_type, fitness_level } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ message: 'Name, email, and password are required.' });
  }

  try {
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ message: 'A user with this email already exists.' });
    }

    const result = await pool.query(
      `INSERT INTO users (name, email, password, weight_kg, height_cm, goal_type, fitness_level)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, email, goal_type, fitness_level;`,
      [name, email, password, weight_kg || null, height_cm || null, goal_type || null, fitness_level || null]
    );

    await recordActivityDay(result.rows[0].id, 'login');
    await createUserSession(result.rows[0].id, res);
    await unlockAchievement(result.rows[0].id, 'account_created');
    await unlockAchievement(result.rows[0].id, 'daily_visit');
    res.status(201).json({ message: 'User created successfully.', user: result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: 'Failed to create user.', error: error.message });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required.' });
  }

  try {
    const result = await pool.query(
      'SELECT id, name, email, goal_type, fitness_level FROM users WHERE email = $1 AND password = $2',
      [email, password]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    await recordActivityDay(result.rows[0].id, 'login');
    await createUserSession(result.rows[0].id, res);
    await unlockAchievement(result.rows[0].id, 'daily_visit');
    res.json({ message: 'Login successful.', user: result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: 'Login failed.', error: error.message });
  }
});

// User goals and meal tracking routes
app.post('/api/goals', requireAuthenticatedUser, async (req, res) => {
  const { title, description, goal_type, equipment, fitness_level, target_weight, daily_steps } = req.body;
  const dailyStepsTarget = daily_steps === undefined || daily_steps === null || daily_steps === ''
    ? null
    : Number(daily_steps);

  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ message: 'A goal title is required.' });
  }
  if (dailyStepsTarget !== null &&
      (!Number.isSafeInteger(dailyStepsTarget) || dailyStepsTarget <= 0 || dailyStepsTarget > 200000)) {
    return res.status(400).json({ message: 'Daily step targets must be between 1 and 200,000.' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO goals (user_id, title, description, goal_type, equipment, fitness_level, target_weight, daily_steps)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *;`,
      [
        req.authenticatedUser.id,
        title.trim(),
        description || '',
        goal_type || null,
        equipment || null,
        fitness_level || null,
        target_weight || null,
        dailyStepsTarget,
      ]
    );

    await unlockAchievement(req.authenticatedUser.id, 'first_goal');
    res.status(201).json({ message: 'Goal saved successfully.', goal: result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: 'Failed to save goal.', error: error.message });
  }
});

app.post('/api/steps', requireAuthenticatedUser, async (req, res) => {
  const steps = req.body.steps;
  if (!Number.isSafeInteger(steps) || steps < 0 || steps > 200000) {
    return res.status(400).json({ message: 'Enter a whole number of steps between 0 and 200,000.' });
  }

  const userId = req.authenticatedUser.id;
  try {
    const goalResult = await pool.query(
      `SELECT daily_steps
       FROM goals
      WHERE user_id = $1 AND daily_steps BETWEEN 1 AND 200000
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [userId]
    );
    if (goalResult.rows.length === 0) {
      return res.status(400).json({ message: 'Set a daily step target before logging your steps.' });
    }

    const targetSteps = Number(goalResult.rows[0].daily_steps);
    await pool.query(
      `INSERT INTO step_logs (user_id, logged_on, steps)
       VALUES ($1, CURRENT_DATE, $2)
       ON CONFLICT (user_id, logged_on)
       DO UPDATE SET steps = EXCLUDED.steps`,
      [userId, steps]
    );

    let currentStreak = await getCurrentStreak(userId, 'step_goal');
    let newlyEarned = [];
    const metGoal = steps >= targetSteps;
    if (metGoal) {
      const firstStepGoal = await unlockAchievement(userId, 'first_step_goal');
      const streakResult = await recordActivityDay(userId, 'step_goal');
      currentStreak = streakResult.currentStreak;
      newlyEarned = [...(firstStepGoal ? [firstStepGoal] : []), ...streakResult.unlocked];
    }

    res.json({
      message: metGoal ? 'You met your daily step target!' : 'Today’s step count was saved.',
      steps,
      target_steps: targetSteps,
      met_goal: metGoal,
      current_streak: currentStreak,
      newly_earned: newlyEarned,
    });
  } catch (error) {
    console.error('Unable to save daily steps:', error.message);
    res.status(500).json({ message: 'Unable to save today’s steps.' });
  }
});

app.get('/api/goals/:userId', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM goals WHERE user_id = $1 ORDER BY created_at DESC', [req.params.userId]);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: 'Unable to load goals.', error: error.message });
  }
});

app.post('/api/meals', requireAuthenticatedUser, async (req, res) => {
  const { meal_name, meal_type, calories, protein_g, carbs_g, fats_g } = req.body;

  if (!meal_name || !meal_type || !calories) {
    return res.status(400).json({ message: 'Meal name, meal type, and calories are required.' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO meals (user_id, meal_name, meal_type, calories, protein_g, carbs_g, fats_g)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *;`,
      [
        req.authenticatedUser.id,
        meal_name,
        meal_type,
        calories,
        protein_g || 0,
        carbs_g || 0,
        fats_g || 0,
      ]
    );

    await unlockAchievement(req.authenticatedUser.id, 'first_meal');
    await recordActivityDay(req.authenticatedUser.id, 'meal');
    res.status(201).json({ message: 'Meal saved successfully.', meal: result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: 'Failed to save meal.', error: error.message });
  }
});

app.get('/api/meals/:userId', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM meals WHERE user_id = $1 ORDER BY consumed_at DESC', [req.params.userId]);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: 'Unable to load meals.', error: error.message });
  }
});

// Start the server and initialize the database
initializeDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}).catch((error) => {
  console.error('Database initialization failed; server was not started:', error);
  process.exitCode = 1;
});
