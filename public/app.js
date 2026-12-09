// Handles login, dashboard actions, and community feed interactions.
const userStorageKey = 'wellness-user';
const followUpdateStorageKey = (userId) => `wellness-follow-update-${userId}`;
const communityPostDraftKey = 'wellness-community-post-draft';

const prepareCommunityPost = (title, contents) => {
  sessionStorage.setItem(communityPostDraftKey, JSON.stringify({ title, contents }));
  window.location.href = '/community.html';
};

// Handles the Checks of if the user is signed in, if not redirect to login page
const ensureLoggedIn = () => {
  const user = JSON.parse(localStorage.getItem(userStorageKey) || 'null');
  if (!user && window.location.pathname !== '/login') {
    window.location.href = '/login';
    return null;
  }
  return user;
};

const showMessage = (element, text, type = '') => {
  if (!element) return;
  element.textContent = text;
  element.className = `message ${type}`.trim();
};

const logout = async (messageElement) => {
  try {
    await request('/api/logout', { method: 'POST' });
    localStorage.removeItem(userStorageKey);
    window.location.href = '/login';
  } catch (error) {
    showMessage(messageElement, error.message, 'error');
  }
};

const unlockAchievement = async (key) => {
  try {
    const result = await request('/api/achievements/unlock', {
      method: 'POST',
      body: JSON.stringify({ key }),
    });
    return result.achievement;
  } catch (error) {
    console.warn(error.message);
    return null;
  }
};

const loadAchievements = async () => {
  try {
    return await request('/api/achievements');
  } catch (error) {
    console.warn(error.message);
    return { achievements: [], earnedCount: 0 };
  }
};

const renderAchievements = (container, achievements, onShare) => {
  if (!container) return;
  container.replaceChildren();

  achievements.forEach((badge) => {
    const item = document.createElement('div');
    item.className = badge.earned ? 'achievement-card earned' : 'achievement-card locked';

    const icon = document.createElement('span');
    icon.className = 'achievement-icon';
    icon.textContent = badge.icon;

    const details = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = badge.name;
    const description = document.createElement('p');
    description.textContent = badge.description;

    details.append(name, description);
    item.append(icon, details);

    if (badge.earned && onShare) {
      const shareButton = document.createElement('button');
      shareButton.className = 'secondary-btn achievement-share-btn';
      shareButton.type = 'button';
      shareButton.textContent = 'Share';
      shareButton.setAttribute('aria-label', `Share ${badge.name} achievement`);
      shareButton.addEventListener('click', () => onShare(badge));
      item.append(shareButton);
    }

    container.append(item);
  });
};


const request = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'Request failed.');
  }

  return data;
};

// Handling login and signup page behavior
const initLoginPage = () => {
  const tabs = document.querySelectorAll('.tab');
  const forms = {
    login: document.getElementById('login-form'),
    signup: document.getElementById('signup-form'),
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      tabs.forEach((item) => item.classList.toggle('active', item === tab));
      forms.login.classList.toggle('active', target === 'login');
      forms.signup.classList.toggle('active', target === 'signup');
    });
  });

  forms.login?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = document.getElementById('auth-message');

    try {
      const payload = {
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value,
      };

      const data = await request('/api/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      localStorage.setItem(userStorageKey, JSON.stringify(data.user));
      showMessage(message, 'Login successful. Redirecting...', 'success');
      window.location.href = '/';
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });

  forms.signup?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = document.getElementById('auth-message');

    try {
      const payload = {
        name: document.getElementById('signup-name').value,
        email: document.getElementById('signup-email').value,
        password: document.getElementById('signup-password').value,
      };

      const data = await request('/api/users', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      localStorage.setItem(userStorageKey, JSON.stringify(data.user));
      showMessage(message, 'Account created. Redirecting...', 'success');
      window.location.href = '/';
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });
};

// Home dashboard behavior for saving goals and meals.
// Personal tracking goals, meal logging, and fitness tracking. WIP
const initHomePage = () => {
  const user = ensureLoggedIn();
  if (!user) return;

  const badgeCount = document.querySelector('.stat-grid .stat-box:last-child .stat-value');
  loadAchievements().then((data) => {
    if (badgeCount) badgeCount.textContent = data.earnedCount;
  });

  const goalForm = document.getElementById('goal-form');
  const mealForm = document.getElementById('meal-form');
  const stepsForm = document.getElementById('steps-form');
  const shareStepsButton = document.getElementById('share-steps-target');
  const logoutBtn = document.getElementById('logout-btn');
  let stepPostDraft = null;

  logoutBtn?.addEventListener('click', () => logout(null));
  shareStepsButton?.addEventListener('click', () => {
    if (!stepPostDraft) return;
    try {
      prepareCommunityPost(stepPostDraft.title, stepPostDraft.contents);
    } catch (error) {
      showMessage(document.getElementById('steps-message'), error.message, 'error');
    }
  });

  goalForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = document.getElementById('goal-message');

    try {
      const payload = {
        user_id: user.id,
        title: document.getElementById('goal-title').value,
        description: document.getElementById('goal-notes').value,
        goal_type: document.getElementById('goal-type').value,
        fitness_level: document.getElementById('goal-fitness-level').value,
        equipment: document.getElementById('goal-equipment').value,
        daily_steps: Number(document.getElementById('goal-steps').value) || null,
      };

      await request('/api/goals', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      showMessage(message, 'Goal saved successfully.', 'success');
      goalForm.reset();
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });

  mealForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = document.getElementById('meal-message');

    try {
      const payload = {
        user_id: user.id,
        meal_name: document.getElementById('meal-name').value,
        meal_type: document.getElementById('meal-type').value,
        calories: Number(document.getElementById('meal-calories').value),
        protein_g: Number(document.getElementById('meal-protein').value) || 0,
        carbs_g: Number(document.getElementById('meal-carbs').value) || 0,
        fats_g: Number(document.getElementById('meal-fats').value) || 0,
      };

      await request('/api/meals', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      showMessage(message, 'Meal logged successfully.', 'success');
      mealForm.reset();
      await loadTodayStats();
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });


  // Step Goals and Acheivements
  stepsForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = document.getElementById('steps-message');
    const steps = Number(document.getElementById('steps-today').value);
    shareStepsButton.hidden = true;
    stepPostDraft = null;

    try {
      const result = await request('/api/steps', {
        method: 'POST',
        body: JSON.stringify({ steps }),
      });
      const earned = result.newly_earned.map((achievement) => achievement.name);
      shareStepsButton.hidden = !result.met_goal;
      if (result.met_goal) {
        const achievementMessage = earned.length > 0 ? ` I also earned ${earned.join(', ')}.` : '';
        stepPostDraft = {
          title: 'I reached my daily step target!',
          contents: `I reached my daily step target of ${result.target_steps.toLocaleString()} steps today.${achievementMessage}`,
        };
      }
      const streakMessage = result.met_goal
        ? ` Step-goal streak: ${result.current_streak} day${result.current_streak === 1 ? '' : 's'}.`
        : ` Your target is ${result.target_steps.toLocaleString()} steps.`;
      const earnedMessage = earned.length > 0 ? ` Achievement unlocked: ${earned.join(', ')}!` : '';
      showMessage(message, `${result.message}${streakMessage}${earnedMessage}`, 'success');
      await loadTodayStats();
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });

  const loadTodayStats = async () => {
    try {
      const stats = await request('/api/dashboard/today');
      document.getElementById('today-steps').textContent = Number(stats.steps).toLocaleString();
      document.getElementById('today-sleep').textContent = `${Number(stats.sleep_hours).toLocaleString(undefined, { maximumFractionDigits: 1 })}h`;
      document.getElementById('today-protein').textContent = `${Number(stats.protein_g).toLocaleString()}g`;
      document.getElementById('today-badges').textContent = Number(stats.badges).toLocaleString();
    } catch (error) {
      console.warn(error.message);
    }
  };

  loadTodayStats();
};


// Workouts page
const initWorkoutsPage = () => {
  const user = ensureLoggedIn();
  if (!user) return;

  const greeting = document.getElementById('user-greeting');
  if (greeting) greeting.textContent = `Hello ${user.name}!`;

  const form = document.getElementById('workout-log-form');
  const message = document.getElementById('workout-form-message');
  const recentList = document.getElementById('recent-workouts-list');
  document.getElementById('logout-btn')?.addEventListener('click', () => logout(message));

  const loadWorkouts = async () => {
    try {
      const workouts = await request('/api/workouts/me');
      recentList.replaceChildren();

      if (workouts.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = 'No workouts logged yet.';
        recentList.append(empty);
        return;
      }

      workouts.forEach((workout) => {
        const item = document.createElement('div');
        item.className = 'summary-card';
        item.innerHTML = `<strong>${workout.workout_name}</strong><span>${workout.duration_minutes} min · ${workout.calories_burned} kcal</span>`;
        recentList.append(item);
      });

      const minutes = workouts.reduce((total, workout) => total + Number(workout.duration_minutes || 0), 0);
      const calories = workouts.reduce((total, workout) => total + Number(workout.calories_burned || 0), 0);
      document.getElementById('stat-active-mins').textContent = `${minutes}m`;
      document.getElementById('stat-calories-burned').textContent = calories;
      document.getElementById('stat-weekly-workouts').textContent = workouts.length;
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  };

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();

    try {
      await request('/api/workouts', {
        method: 'POST',
        body: JSON.stringify({
          workout_name: document.getElementById('workout-name').value,
          workout_type: document.getElementById('workout-type').value,
          duration_minutes: Number(document.getElementById('workout-duration').value),
          intensity: document.getElementById('workout-intensity').value,
          calories_burned: Number(document.getElementById('workout-calories').value) || 0,
          notes: document.getElementById('workout-notes').value,
        }),
      });
      form.reset();
      showMessage(message, 'Workout saved successfully.', 'success');
      await loadWorkouts();
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });

  loadWorkouts();
};

// Nutrition page
const initNutritionPage = () => {
  const user = ensureLoggedIn();
  if (!user) return;

  const greeting = document.getElementById('user-greeting');
  if (greeting) greeting.textContent = `Hello ${user.name}!`;

  const quickForm = document.getElementById('quick-calorie-form');
  const message = document.getElementById('calorie-update-message');
  const addWaterButton = document.getElementById('add-water-btn');
  const resetWaterButton = document.getElementById('reset-water-btn');
  const waterCountDisplay = document.getElementById('water-count-display');
  const waterProgress = document.getElementById('bar-water');
  document.getElementById('logout-btn')?.addEventListener('click', () => logout(message));

  const updateWaterDisplay = (amountMl) => {
    const cups = Math.floor(amountMl / 250);
    if (waterCountDisplay) waterCountDisplay.textContent = `${cups} / 8 cups`;
    if (waterProgress) waterProgress.style.width = `${Math.min(100, cups / 8 * 100)}%`;
  };

  const loadWater = async () => {
    try {
      const water = await request('/api/water/today');
      updateWaterDisplay(water.amount_ml);
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  };

  const loadNutrition = async () => {
    try {
      const meals = await request(`/api/meals/${user.id}`);
      const eaten = meals.reduce((total, meal) => total + Number(meal.calories || 0), 0);
      const protein = meals.reduce((total, meal) => total + Number(meal.protein_g || 0), 0);
      const carbs = meals.reduce((total, meal) => total + Number(meal.carbs_g || 0), 0);
      const fats = meals.reduce((total, meal) => total + Number(meal.fats_g || 0), 0);

      document.getElementById('stat-eaten').textContent = `${eaten} kcal`;
      document.getElementById('net-calorie-display').textContent = `${eaten} kcal`;
      document.getElementById('macro-protein-text').textContent = `${protein}g / 150g`;
      document.getElementById('macro-carbs-text').textContent = `${carbs}g / 225g`;
      document.getElementById('macro-fats-text').textContent = `${fats}g / 65g`;

      document.getElementById('bar-protein').style.width = `${Math.min(100, protein / 150 * 100)}%`;
      document.getElementById('bar-carbs').style.width = `${Math.min(100, carbs / 225 * 100)}%`;
      document.getElementById('bar-fats').style.width = `${Math.min(100, fats / 65 * 100)}%`;
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  };

  addWaterButton?.addEventListener('click', async () => {
    addWaterButton.disabled = true;
    try {
      const water = await request('/api/water', { method: 'POST' });
      updateWaterDisplay(water.amount_ml);
      showMessage(message, '1 cup of water added.', 'success');
    } catch (error) {
      showMessage(message, error.message, 'error');
    } finally {
      addWaterButton.disabled = false;
    }
  });

  resetWaterButton?.addEventListener('click', async () => {
    resetWaterButton.disabled = true;
    try {
      await request('/api/water/today', { method: 'DELETE' });
      updateWaterDisplay(0);
      showMessage(message, 'Water reset.', 'success');
    } catch (error) {
      showMessage(message, error.message, 'error');
    } finally {
      resetWaterButton.disabled = false;
    }
  });

  quickForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const eatenCalories = Number(document.getElementById('quick-eaten-input').value) || 0;
    const burnedCalories = Number(document.getElementById('workout-burn-input').value) || 0;
    const baseTarget = Number(document.getElementById('base-goal-input').value) || 2000;

    try {
      if (eatenCalories > 0) {
        await request('/api/meals', {
          method: 'POST',
          body: JSON.stringify({
            user_id: user.id,
            meal_name: 'Quick calorie entry',
            meal_type: 'Snack',
            calories: eatenCalories,
          }),
        });
      }

      await loadNutrition();
      document.getElementById('stat-burned').textContent = `${burnedCalories} kcal`;
      document.getElementById('stat-base-goal').textContent = `${baseTarget} kcal`;
      document.getElementById('stat-total-expenditure').textContent = `${baseTarget + burnedCalories} kcal`;
      const currentEaten = await request(`/api/meals/${user.id}`);
      const totalEaten = currentEaten.reduce((total, meal) => total + Number(meal.calories || 0), 0);
      const net = totalEaten - baseTarget - burnedCalories;
      document.getElementById('net-calorie-display').textContent = `${net} kcal`;
      document.getElementById('deficit-status-label').textContent = net <= 0 ? 'Calorie deficit' : 'Calorie surplus';
      showMessage(message, 'Calorie update saved.', 'success');
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  });

  loadNutrition();
  loadWater();
};

// Community feed behavior
const initCommunityPage = () => {
  const user = ensureLoggedIn();
  if (!user) return;

  unlockAchievement('community_visited');

  const form = document.getElementById('post-form');
  const composer = document.getElementById('post-composer');
  const toggleButton = document.getElementById('toggle-post-form');
  const postList = document.getElementById('post-list');
  const feedFilter = document.getElementById('post-feed-filter');
  const message = document.getElementById('post-message');
  const feedMessage = document.getElementById('feed-message');
  const submitButton = document.getElementById('submit-post');
  const userSearchForm = document.getElementById('user-search-form');
  const userSearch = document.getElementById('user-search');
  const userList = document.getElementById('user-list');
  const peopleMessage = document.getElementById('people-message');

  document.getElementById('logout-btn')?.addEventListener('click', () => logout(feedMessage));

  const changeFollow = async (targetUserId, isFollowing) => {
    await request(`/api/users/${targetUserId}/follow`, {
      method: isFollowing ? 'DELETE' : 'POST',
    });
    try {
      localStorage.setItem(followUpdateStorageKey(user.id), `${Date.now()}-${Math.random()}`);
    } catch (error) {
      console.error('Unable to notify other tabs about follow changes:', error.message);
    }
    await Promise.all([loadUsers(), loadPosts()]);
    showMessage(feedMessage, isFollowing ? 'You unfollowed this user.' : 'You are now following this user.', 'success');
  };

  const createFollowButton = (targetUserId, isFollowing) => {
    const button = document.createElement('button');
    button.className = 'secondary-btn';
    button.type = 'button';
    button.textContent = isFollowing ? 'Unfollow' : 'Follow';
    button.setAttribute('aria-pressed', String(isFollowing));
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await changeFollow(targetUserId, isFollowing);
      } catch (error) {
        showMessage(feedMessage, error.message, 'error');
        button.disabled = false;
      }
    });
    return button;
  };

  const loadUsers = async () => {
    userList.replaceChildren();
    showMessage(peopleMessage, '');
    try {
      const users = await request(`/api/users?search=${encodeURIComponent(userSearch.value.trim())}`);
      if (users.length === 0) {
        const emptyMessage = document.createElement('p');
        emptyMessage.className = 'empty-feed';
        emptyMessage.textContent = 'No community members found.';
        userList.append(emptyMessage);
        return;
      }

      users.forEach((person) => {
        const row = document.createElement('div');
        row.className = 'user-row';
        const name = document.createElement('strong');
        name.textContent = person.name;
        const followerCount = document.createElement('span');
        followerCount.className = 'user-follower-count';
        followerCount.textContent = `${person.follower_count} followers`;
        row.append(name, followerCount, createFollowButton(person.id, person.is_following));
        userList.append(row);
      });
    } catch (error) {
      showMessage(peopleMessage, error.message, 'error');
    }
  };

  const setComposerOpen = (isOpen) => {
    composer.hidden = !isOpen;
    toggleButton.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen) {
      form.reset();
      showMessage(message, '');
    }
  };


  toggleButton.addEventListener('click', () => setComposerOpen(composer.hidden));
  document.getElementById('cancel-post').addEventListener('click', () => setComposerOpen(false));

  const preparedDraft = sessionStorage.getItem(communityPostDraftKey);
  if (preparedDraft) {
    sessionStorage.removeItem(communityPostDraftKey);
    try {
      const draft = JSON.parse(preparedDraft);
      document.getElementById('post-title').value = draft.title;
      document.getElementById('post-contents').value = draft.contents;
      setComposerOpen(true);
    } catch (error) {
      showMessage(feedMessage, `Unable to restore the prepared post: ${error.message}`, 'error');
    }
  }

  const loadPosts = async () => {
    postList.replaceChildren();
    const feed = feedFilter.value;

    // Fetch and display posts based on the selected feed listed here
    try {
      const posts = await request(`/api/posts?feed=${encodeURIComponent(feed)}`);
      if (posts.length === 0) {
        const emptyMessage = document.createElement('p');
        emptyMessage.className = 'card empty-feed';
        const emptyMessages = {
          recent: 'No posts yet. Be the first to share something!',
          mine: 'You haven’t shared any posts yet.',
          recommended: 'No recommended posts yet. Recommendations are based on shared fitness goals or fitness levels.',
          friends: 'No posts from people you follow yet.',
        };
        emptyMessage.textContent = emptyMessages[feed] || 'No posts found.';
        postList.append(emptyMessage);
        return;
      }

      posts.forEach((post) => {
        const article = document.createElement('article');
        article.className = 'card community-post';

        const title = document.createElement('h2');
        title.textContent = post.title;
        const metadata = document.createElement('p');
        metadata.className = 'post-metadata';
        metadata.textContent = `By ${post.author} · ${new Date(post.created_at).toLocaleString()}`;
        const contents = document.createElement('p');
        contents.className = 'post-contents';
        contents.textContent = post.contents;
        article.append(title, metadata, contents);
        if (Number(post.user_id) !== Number(user.id)) {
          const authorActions = document.createElement('div');
          authorActions.className = 'post-author-actions';
          authorActions.append(createFollowButton(post.user_id, post.is_following));
          article.append(authorActions);
        }
        (post.image_urls || []).forEach((imageUrl) => {
          const image = document.createElement('img');
          image.src = imageUrl;
          image.alt = `Photo attached to ${post.title}`;
          image.loading = 'lazy';
          article.append(image);
        });
        (post.video_urls || []).forEach((videoUrl) => {
          const video = document.createElement('video');
          video.src = videoUrl;
          video.controls = true;
          video.preload = 'metadata';
          video.playsInline = true;
          video.setAttribute('aria-label', `Video attached to ${post.title}`);
          article.append(video);
        });

        if (Number(post.user_id) === Number(user.id)) {
          const actions = document.createElement('div');
          actions.className = 'user-post-controls';

          const editButton = document.createElement('button');
          editButton.className = 'ghost-action-btn';
          editButton.type = 'button';
          editButton.textContent = 'Edit';
          editButton.setAttribute('aria-expanded', 'false');
          editButton.setAttribute('aria-controls', `edit-post-${post.id}`);

          const deleteButton = document.createElement('button');
          deleteButton.className = 'danger-action-btn';
          deleteButton.type = 'button';
          deleteButton.textContent = 'Delete';

          const editForm = document.createElement('form');
          editForm.className = 'edit-post-box';
          editForm.id = `edit-post-${post.id}`;
          editForm.hidden = true;
          const titleLabel = document.createElement('label');
          titleLabel.textContent = 'Title';
          const titleInput = document.createElement('input');
          titleInput.name = 'title';
          titleInput.maxLength = 150;
          titleInput.required = true;
          titleInput.value = post.title;
          titleLabel.append(titleInput);

          const contentsLabel = document.createElement('label');
          contentsLabel.textContent = 'Post';
          const contentsInput = document.createElement('textarea');
          contentsInput.name = 'contents';
          contentsInput.rows = 5;
          contentsInput.maxLength = 10000;
          contentsInput.required = true;
          contentsInput.value = post.contents;
          contentsLabel.append(contentsInput);

          const formActions = document.createElement('div');
          formActions.className = 'edit-post-footer';
          const saveButton = document.createElement('button');
          saveButton.className = 'save-post-btn';
          saveButton.type = 'submit';
          saveButton.textContent = 'Save changes';
          const cancelButton = document.createElement('button');
          cancelButton.className = 'cancel-post-btn';
          cancelButton.type = 'button';
          cancelButton.textContent = 'Cancel';
          formActions.append(saveButton, cancelButton);
          editForm.append(titleLabel, contentsLabel, formActions);
          actions.append(editButton, deleteButton);
          article.append(actions, editForm);

          editButton.addEventListener('click', () => {
            editForm.hidden = !editForm.hidden;
            const isOpen = !editForm.hidden;
            editButton.setAttribute('aria-expanded', String(isOpen));
            editButton.textContent = isOpen ? 'Close editor' : 'Edit';
            if (isOpen) titleInput.focus();
          });
          cancelButton.addEventListener('click', () => {
            titleInput.value = post.title;
            contentsInput.value = post.contents;
            editForm.hidden = true;
            editButton.textContent = 'Edit';
            editButton.setAttribute('aria-expanded', 'false');
          });
          editForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            saveButton.disabled = true;
            saveButton.textContent = 'Saving...';
            try {
              await request(`/api/posts/${post.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                  title: titleInput.value,
                  contents: contentsInput.value,
                }),
              });
              await loadPosts();
              showMessage(feedMessage, 'Post updated successfully.', 'success');
            } catch (error) {
              showMessage(feedMessage, error.message, 'error');
              saveButton.disabled = false;
              saveButton.textContent = 'Save changes';
            }
          });
          deleteButton.addEventListener('click', async () => {
            if (!window.confirm('Delete this post? This cannot be undone.')) return;
            deleteButton.disabled = true;
            deleteButton.textContent = 'Deleting...';
            try {
              await request(`/api/posts/${post.id}`, {
                method: 'DELETE',
              });
              await loadPosts();
              showMessage(feedMessage, 'Post deleted successfully.', 'success');
            } catch (error) {
              showMessage(feedMessage, error.message, 'error');
              deleteButton.disabled = false;
              deleteButton.textContent = 'Delete';
            }
          });
        }

        postList.append(article);
      });
    } catch (error) {
      showMessage(postList, error.message, 'error');
    }
  };

  feedFilter.addEventListener('change', loadPosts);
  userSearchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    loadUsers();
  });

  // Handling post submission
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showMessage(message, '');
    showMessage(feedMessage, '');
    submitButton.disabled = true;

    try {
      const formData = new FormData(form);
      await request('/api/posts', { method: 'POST', body: formData });
      form.reset();
      setComposerOpen(false);
      await loadPosts();
      showMessage(feedMessage, 'Post shared successfully.', 'success');
    } catch (error) {
      showMessage(message, error.message, 'error');
    } finally {
      submitButton.disabled = false;
    }
  });

  loadPosts();
  loadUsers();
};

// Profile page behavior
const initProfilePage = () => {
  const user = ensureLoggedIn();
  if (!user) return;

  const greeting = document.getElementById('user-greeting');
  if (greeting) greeting.textContent = `Hello ${user.name}!`;

  const statsMessage = document.getElementById('stats-message');
  const totalStepsStat = document.getElementById('total-steps-stat');
  const totalWaterStat = document.getElementById('total-water-stat');
  const mealsLoggedStat = document.getElementById('meals-logged-stat');
  const weightChangeStat = document.getElementById('weight-change-stat');
  const waterForm = document.getElementById('water-log-form');
  const waterButton = document.getElementById('submit-water-log');
  const weightForm = document.getElementById('weight-checkin-form');
  const weightButton = document.getElementById('submit-weight-checkin');
  const weightShareButton = document.getElementById('share-weight-milestone');
  let weightMilestonePost = null;

  weightShareButton.addEventListener('click', () => {
    if (!weightMilestonePost) return;
    try {
      prepareCommunityPost(weightMilestonePost.title, weightMilestonePost.contents);
    } catch (error) {
      showMessage(document.getElementById('weight-message'), error.message, 'error');
    }
  });

  const loadProfileStats = async () => {
    try {
      const stats = await request('/api/stats/me');
      totalStepsStat.textContent = Number(stats.total_steps).toLocaleString();
      totalWaterStat.textContent = `${Number(stats.water_liters).toLocaleString(undefined, {
        maximumFractionDigits: 2,
      })} L`;
      mealsLoggedStat.textContent = Number(stats.meals_logged).toLocaleString();

      if (stats.weight_checkins === 0) {
        weightChangeStat.textContent = 'No check-ins';
      } else if (stats.weight_checkins === 1) {
        weightChangeStat.textContent = 'Baseline saved';
      } else if (stats.weight_change_lbs > 0) {
        weightChangeStat.textContent = `${Number(stats.weight_change_lbs).toLocaleString()} lb lost`;
      } else if (stats.weight_change_lbs < 0) {
        weightChangeStat.textContent = `${Math.abs(Number(stats.weight_change_lbs)).toLocaleString()} lb gained`;
      } else {
        weightChangeStat.textContent = 'No change';
      }

      showMessage(statsMessage, '');
    } catch (error) {
      showMessage(statsMessage, error.message, 'error');
    }
  };

  // Handling water log and weight check-in 
  waterForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    waterButton.disabled = true;
    const message = document.getElementById('water-message');
    showMessage(message, '');

    try {
      await request('/api/water', {
        method: 'POST',
        body: JSON.stringify({ amount_liters: Number(document.getElementById('water-liters').value) }),
      });
      waterForm.reset();
      showMessage(message, 'Water entry saved.', 'success');
      await loadProfileStats();
    } catch (error) {
      showMessage(message, error.message, 'error');
    } finally {
      waterButton.disabled = false;
    }
  });

  weightForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    weightButton.disabled = true;
    const message = document.getElementById('weight-message');
    weightShareButton.hidden = true;
    weightMilestonePost = null;
    showMessage(message, '');

    try {
      const result = await request('/api/weight', {
        method: 'POST',
        body: JSON.stringify({ weight_lbs: Number(document.getElementById('weight-lbs').value) }),
      });
      weightForm.reset();
      const earned = result.newly_earned || [];
      weightShareButton.hidden = earned.length === 0;
      if (earned.length > 0) {
        const milestoneNames = earned.map((achievement) => achievement.name);
        const loss = Number(result.weight_change_lbs).toLocaleString();
        weightMilestonePost = {
          title: `I reached a weight-loss milestone!`,
          contents: `I’ve lost ${loss} lb compared with my first weight check-in and earned ${milestoneNames.join(', ')}.`,
        };
        showMessage(message, `Weight check-in saved. Achievement unlocked: ${milestoneNames.join(', ')}!`, 'success');
      } else {
        showMessage(message, 'Weight check-in saved.', 'success');
      }
      await loadProfileStats();
      await refreshProfileAchievements();
    } catch (error) {
      showMessage(message, error.message, 'error');
    } finally {
      weightButton.disabled = false;
    }
  });

  // Loading profile stats and recent records
  loadProfileStats();
  loadProfileLists();

  const achievementContainer = document.getElementById('achievements-content');
  const streakContainer = document.getElementById('achievement-streaks');
  const shareComposer = document.getElementById('achievement-share-composer');
  const shareForm = document.getElementById('achievement-share-form');
  const shareTitle = document.getElementById('achievement-share-title');
  const shareContents = document.getElementById('achievement-share-contents');
  const shareMessage = document.getElementById('achievement-share-message');
  const shareStatus = document.getElementById('achievement-share-status');
  const shareButton = document.getElementById('submit-achievement-share');

  const openShareComposer = (achievement) => {
    shareTitle.value = `I earned the ${achievement.name} achievement!`;
    shareContents.value = `${achievement.icon} I just earned the ${achievement.name} achievement in WellnessFlow. ${achievement.description}`;
    showMessage(shareMessage, '');
    showMessage(shareStatus, '');
    shareComposer.hidden = false;
    shareComposer.scrollIntoView({ behavior: 'smooth', block: 'center' });
    shareContents.focus({ preventScroll: true });
  };

  const refreshProfileAchievements = async () => {
    const data = await loadAchievements();
    renderAchievements(achievementContainer, data.achievements, openShareComposer);
    renderStreaks(data.streaks);
  };

  document.getElementById('cancel-achievement-share').addEventListener('click', () => {
    shareForm.reset();
    shareComposer.hidden = true;
    showMessage(shareMessage, '');
  });

  shareForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    shareButton.disabled = true;
    showMessage(shareMessage, '');

    try {
      await request('/api/posts', {
        method: 'POST',
        body: new FormData(shareForm),
      });
      shareForm.reset();
      shareComposer.hidden = true;
      showMessage(shareStatus, 'Achievement shared with the community.', 'success');
    } catch (error) {
      showMessage(shareMessage, error.message, 'error');
    } finally {
      shareButton.disabled = false;
    }
  });

  const followingList = document.getElementById('following-list');
  const followersList = document.getElementById('followers-list');
  const followingCount = document.getElementById('following-count');
  const followersCount = document.getElementById('followers-count');
  const followingToggle = document.getElementById('following-toggle');
  const followersToggle = document.getElementById('followers-toggle');
  const connectionsMessage = document.getElementById('connections-message');

  const renderConnections = (list, countElement, people, emptyText) => {
    countElement.textContent = String(people.length);
    list.replaceChildren();
    if (people.length === 0) {
      const emptyItem = document.createElement('li');
      emptyItem.className = 'empty-feed';
      emptyItem.textContent = emptyText;
      list.append(emptyItem);
      return;
    }

    people.forEach((person) => {
      const item = document.createElement('li');
      item.textContent = person.name;
      list.append(item);
    });
  };

  const renderStreaks = (streaks = {}) => {
    const activities = [
      { key: 'login', label: 'Daily sign-ins', icon: '📅' },
      { key: 'meal', label: 'Meal logging', icon: '🥗' },
      { key: 'step_goal', label: 'Daily step goal', icon: '👟' },
    ];
    streakContainer.replaceChildren();

    activities.forEach(({ key, label, icon }) => {
      const card = document.createElement('div');
      card.className = 'streak-card';
      const name = document.createElement('strong');
      name.textContent = `${icon} ${label}`;
      const count = document.createElement('span');
      const days = Number(streaks[key]) || 0;
      count.textContent = `${days} day${days === 1 ? '' : 's'}`;
      card.append(name, count);
      streakContainer.append(card);
    });
  };

  const toggleConnections = (button, list) => {
    const isExpanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!isExpanded));
    list.hidden = isExpanded;
  };

  followingToggle.addEventListener('click', () => toggleConnections(followingToggle, followingList));
  followersToggle.addEventListener('click', () => toggleConnections(followersToggle, followersList));

  const loadConnections = async () => {
    try {
      const connections = await request('/api/users/me/follows');
      renderConnections(followingList, followingCount, connections.following, 'You are not following anyone yet.');
      renderConnections(followersList, followersCount, connections.followers, 'You do not have any followers yet.');
      showMessage(connectionsMessage, '');
    } catch (error) {
      showMessage(connectionsMessage, error.message, 'error');
    }
  };

  window.addEventListener('storage', (event) => {
    if (event.key === followUpdateStorageKey(user.id)) loadConnections();
  });
  loadConnections();

  unlockAchievement('profile_visited')
    .then(refreshProfileAchievements);

  document.getElementById('logout-btn')?.addEventListener('click', () => logout(null));

  // Load profile-specific data: goals and meal logs
  const loadProfileLists = async () => {
    const goalsContainer = document.getElementById('fitness-goals-content');
    const logsContainer = document.getElementById('personal-logs-content');

    try {
      const goals = await request(`/api/goals/${user.id}`);
      goalsContainer.replaceChildren();

      if (goals.length === 0) {
        goalsContainer.textContent = 'No fitness goals saved yet.';
      } else {
        goals.slice(0, 5).forEach((goal) => {
          const item = document.createElement('p');
          item.textContent = goal.title;
          goalsContainer.append(item);
        });
      }

      const meals = await request(`/api/meals/${user.id}`);
      logsContainer.replaceChildren();

      if (meals.length === 0) {
        logsContainer.textContent = 'No meal logs yet.';
      } else {
        meals.slice(0, 5).forEach((meal) => {
          const item = document.createElement('p');
          item.textContent = `${meal.meal_name} · ${meal.calories} kcal`;
          logsContainer.append(item);
        });
      }
    } catch (error) {
      showMessage(statsMessage, error.message, 'error');
    }
  };

  loadProfileLists();
};

// Initialize the appropriate page - continue to add more
document.addEventListener('DOMContentLoaded', () => {
  if (window.location.pathname === '/login' || window.location.pathname === '/login.html') {
    initLoginPage();
    return;
  }

  if (window.location.pathname === '/community' || window.location.pathname === '/community.html') {
    initCommunityPage();
    return;
  }

  if (window.location.pathname === '/profile' || window.location.pathname === '/profile.html') {
    initProfilePage();
    return;
  }

  if (window.location.pathname === '/workouts' || window.location.pathname === '/workouts.html') {
    initWorkoutsPage();
    return;
  }

  if (window.location.pathname === '/nutrition' || window.location.pathname === '/nutrition.html') {
    initNutritionPage();
    return;
  }

  initHomePage();
});
