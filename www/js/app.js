/* ============================================================
   app.js — CitizensReport (final, deep-link + login-aware)
   Senior Mobile App Engineer — production-ready client
   ============================================================ */

document.addEventListener("DOMContentLoaded", initApp);

const baseUrl = "http://localhost:10004/wp-json/wp/v2";
const jwtUrl = "http://localhost:10004/wp-json/jwt-auth/v1/token";

// Category mapping (update IDs to match your WP categories)
const categoryMap = {
  Accident: 2,
  Fighting: 3,
  Rioting: 4,
  Other: 1,
};

// Global state
let authToken = localStorage.getItem("authToken") || null;
let currentUserName = localStorage.getItem("currentUserName") || null;
let currentUserId = localStorage.getItem("currentUserId") || null;
let allIncidents = [];

async function initApp() {
  console.log("📱 CitizensReport Ready");

  // Load cache for quick UX
  const cached = localStorage.getItem("incidents");
  if (cached) renderIncidents(JSON.parse(cached));

  await getIncidents();

  // LOGIN
  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = document.getElementById("username").value.trim();
      const password = document.getElementById("password").value.trim();
      await login(username, password);
    });
  }

  // LOGOUT
  document.getElementById("logoutBtn")?.addEventListener("click", logout);

  // IMAGE PREVIEW
  const fileInput = document.getElementById("imageInput");
  if (fileInput) {
    fileInput.addEventListener("change", (e) => {
      const file = e.target.files[0];
      const preview = document.getElementById("imagePreview");
      if (file && preview) {
        const reader = new FileReader();
        reader.onload = () => {
          preview.innerHTML = `<img src="${reader.result}" alt="Preview" />`;
          preview.classList.remove("hidden");
        };
        reader.readAsDataURL(file);
      } else if (preview) {
        preview.classList.add("hidden");
        preview.innerHTML = "";
      }
    });
  }

  // INCIDENT FORM SUBMIT
  const form = document.getElementById("incidentForm");
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = document.getElementById("title").value.trim();
      const description = document.getElementById("description").value.trim();
      const categoryName = document.getElementById("category").value;
      const file = document.getElementById("imageInput").files[0];

      if (!authToken) {
        showToast("⚠️ Please log in first.", "error");
        return;
      }
      if (!title || !description || !categoryName) {
        showToast("⚠️ Please fill all fields.", "error");
        return;
      }

      showLoader(true);
      const location = await getLocation();
      let content = description;
      if (location) content += `\n\n📍 Location: ${location.lat}, ${location.lng}`;

      await addIncident(title, content, categoryName, file);

      form.reset();
      const preview = document.getElementById("imagePreview");
      if (preview) {
        preview.classList.add("hidden");
        preview.innerHTML = "";
      }
      showLoader(false);
    });
  }

  // FILTERS
  document.querySelectorAll(".filters button, .filter-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cat = btn.dataset.cat || btn.textContent.trim();
      if (cat.toLowerCase() === "all") await getIncidents();
      else await filterIncidents(cat);
    });
  });

  // MY REPORTS
  const myReportsBtn = document.getElementById("myReportsBtn");
  if (myReportsBtn) {
    myReportsBtn.addEventListener("click", () => {
      if (!currentUserId) {
        showToast("⚠️ Please log in to view your reports.", "error");
        return;
      }
      filterMyReports();
    });
  }

  // Cordova deviceready → OneSignal push init
  document.addEventListener("deviceready", () => {
    console.log("📲 Cordova deviceready");
    initPushNotifications();
  });

  syncLoginStateToUI();
}

/* ============================================================
   OneSignal Push — client side + deep-link behavior
   ============================================================ */
function initPushNotifications() {
  if (!window.plugins || !window.plugins.OneSignal) {
    console.warn("⚠️ OneSignal plugin not available (Cordova build required).");
    return;
  }

  const ONESIGNAL_APP_ID = "c96efc3f-cd5a-4f0c-a8ff-f9072804e05e"; // replace in production
  window.plugins.OneSignal.setAppId(ONESIGNAL_APP_ID);

  window.plugins.OneSignal.setNotificationWillShowInForegroundHandler(
    (notificationReceivedEvent) => {
      const notification = notificationReceivedEvent.getNotification();
      console.log("🔔 Foreground notification:", notification);
      showToast(`🔔 ${notification.title}: ${notification.body}`);
      notificationReceivedEvent.complete(notification);
    }
  );

  window.plugins.OneSignal.setNotificationOpenedHandler(async (openedEvent) => {
    const additional = openedEvent?.notification?.additionalData || null;
    const postId = additional?.post_id || additional?.id || null;
    if (postId) {
      console.log("🔗 Deep-linking to post id:", postId);
      await openIncidentById(postId);
    } else {
      await getIncidents();
    }
  });

  window.plugins.OneSignal.promptForPushNotificationsWithUserResponse((accepted) =>
    console.log("Push permission accepted:", accepted)
  );

  console.log("✅ OneSignal client initialized.");
}

/* ============================================================
   AUTH
   ============================================================ */
async function login(username, password) {
  try {
    showLoader(true);
    const res = await fetch(jwtUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Login failed");

    authToken = data.token;
    currentUserName =
      data.user_display_name || (data.user && data.user.display_name) || username;
    currentUserId = data.user_id || (data.user && data.user.id) || null;

    localStorage.setItem("authToken", authToken);
    localStorage.setItem("currentUserName", currentUserName);
    if (currentUserId) localStorage.setItem("currentUserId", currentUserId);

    showToast(`👋 Welcome, ${currentUserName}!`);
    syncLoginStateToUI();
  } catch (err) {
    console.error("login error:", err);
    showToast("❌ " + (err.message || "Login failed"), "error");
  } finally {
    showLoader(false);
  }
}

function logout() {
  localStorage.clear();
  authToken = null;
  currentUserId = null;
  currentUserName = null;
  showToast("👋 Logged out successfully.");
  syncLoginStateToUI();
}

function syncLoginStateToUI() {
  const loginSection = document.getElementById("loginSection");
  const addIncidentSection = document.getElementById("addIncidentSection");
  const filterSection = document.getElementById("filterSection");
  const incidentListSection = document.getElementById("incidentListSection");

  if (authToken) {
    loginSection?.classList.add("hidden");
    addIncidentSection?.classList.remove("hidden");
    filterSection?.classList.remove("hidden");
    incidentListSection?.classList.remove("hidden");

    const status = document.getElementById("loginStatus");
    if (status) status.textContent = `Logged in as ${currentUserName || "User"}`;
  } else {
    loginSection?.classList.remove("hidden");
    addIncidentSection?.classList.add("hidden");
    filterSection?.classList.add("hidden");
    incidentListSection?.classList.add("hidden");
  }
}

/* ============================================================
   INCIDENTS: list, create, filter
   ============================================================ */
async function getIncidents(query = "") {
  try {
    showLoader(true);
    const url = query ? `${baseUrl}/posts${query}` : `${baseUrl}/posts?_embed&per_page=20`;
    const res = await fetch(url);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error(data.message || "Unable to fetch posts");
    allIncidents = data;
    renderIncidents(data);
    localStorage.setItem("incidents", JSON.stringify(data));
  } catch (err) {
    console.error("getIncidents error:", err);
    showToast("❌ Failed to load incidents.", "error");
  } finally {
    showLoader(false);
  }
}

async function addIncident(title, content, categoryName, file) {
  try {
    let mediaId = null;
    if (file) {
      const formData = new FormData();
      formData.append("file", file, file.name);
      const uploadRes = await fetch(`${baseUrl}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: formData,
      });
      const uploadData = await uploadRes.json();
      if (uploadRes.ok) mediaId = uploadData.id;
      else showToast("⚠️ Image upload failed.", "error");
    }

    const postRes = await fetch(`${baseUrl}/posts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title,
        content,
        status: "publish",
        featured_media: mediaId || 0,
        categories: [categoryMap[categoryName] || categoryMap.Other],
      }),
    });

    const postData = await postRes.json();
    if (postRes.ok) {
      showToast("✅ Incident submitted!");
      await getIncidents();
    } else {
      showToast("❌ " + (postData.message || "Failed to submit."), "error");
    }
  } catch (err) {
    console.error("addIncident error:", err);
    showToast("❌ Network error while submitting.", "error");
  }
}

/* ============================================================
   RENDER / FILTER HELPERS
   ============================================================ */
function renderIncidents(incidents) {
  const list = document.getElementById("incidentList");
  if (!list) return;
  list.innerHTML = incidents
    .map((p) => {
      const img =
        p._embedded?.["wp:featuredmedia"]?.[0]?.source_url ||
        p.jetpack_featured_media_url ||
        "";
      const cleanText = (p.content?.rendered || "").replace(/<[^>]+>/g, "");
      const cat = findCategoryFromPost(p) || detectCategory(cleanText);
      const authorName = p._embedded?.author?.[0]?.name || "Unknown";
      const date = new Date(p.date).toLocaleString();

      return `
        <div class="incident ${cat.toLowerCase()}">
          ${img ? `<img src="${img}" class="incident-img" alt="incident image"/>` : ""}
          <span class="category-badge ${cat.toLowerCase()}">${cat}</span>
          <h3>${escapeHtml(p.title?.rendered || "Untitled")}</h3>
          <p class="meta">by ${escapeHtml(authorName)} — ${escapeHtml(date)}</p>
          <p>${escapeHtml(truncate(cleanText, 300))}</p>
        </div>
      `;
    })
    .join("");
}

function findCategoryFromPost(p) {
  if (Array.isArray(p.categories) && p.categories.length > 0) {
    const catId = p.categories[0];
    for (const [name, id] of Object.entries(categoryMap)) if (id === catId) return name;
  }
  return null;
}

function detectCategory(text) {
  const lower = (text || "").toLowerCase();
  if (lower.includes("accident")) return "Accident";
  if (lower.includes("fight")) return "Fighting";
  if (lower.includes("riot")) return "Rioting";
  return "Other";
}

async function filterIncidents(categoryName) {
  const catId = categoryMap[categoryName];
  if (catId) await getIncidents(`?categories=${catId}&_embed&per_page=20`);
  else {
    const filtered = allIncidents.filter((p) =>
      (p.content?.rendered || "").toLowerCase().includes(categoryName.toLowerCase())
    );
    renderIncidents(filtered);
  }
}

function filterMyReports() {
  const filtered = allIncidents.filter((p) => {
    const authorId = p.author || p._embedded?.author?.[0]?.id;
    return authorId && String(authorId) === String(currentUserId);
  });
  renderIncidents(filtered);
}

/* ============================================================
   DEEP-LINK: open single incident by post ID
   ============================================================ */
async function openIncidentById(postId) {
  try {
    showLoader(true);
    const res = await fetch(`${baseUrl}/posts/${postId}?_embed`);
    const post = await res.json();
    if (!res.ok) throw new Error(post.message || "Failed to load post");

    const container = document.getElementById("incidentList");
    if (!container) return;
    const img = post._embedded?.["wp:featuredmedia"]?.[0]?.source_url || "";
    const cat = findCategoryFromPost(post) || detectCategory(post.content?.rendered || "");
    const authorName = post._embedded?.author?.[0]?.name || "Unknown";
    const date = new Date(post.date).toLocaleString();

    container.innerHTML = `
      <div class="incident-detail">
        ${img ? `<img src="${img}" class="incident-img" />` : ""}
        <span class="category-badge ${cat.toLowerCase()}">${cat}</span>
        <h2>${escapeHtml(post.title?.rendered || "Untitled")}</h2>
        <p class="meta">by ${escapeHtml(authorName)} — ${escapeHtml(date)}</p>
        <div class="incident-body">${post.content?.rendered || ""}</div>
        <button id="backToList" class="btn-back">← Back</button>
      </div>
    `;
    document.getElementById("backToList")?.addEventListener("click", getIncidents);
  } catch (err) {
    console.error("openIncidentById error:", err);
    showToast("❌ Failed to open incident.", "error");
  } finally {
    showLoader(false);
  }
}

/* ============================================================
   GEO + UI HELPERS
   ============================================================ */
function getLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000 }
    );
  });
}

function showLoader(show) {
  document.getElementById("loader")?.classList.toggle("hidden", !show);
}

function showToast(message, type = "success") {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.className = `toast ${type}`;
  toast.classList.remove("hidden");
  setTimeout(() => toast.classList.add("hidden"), 3000);
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function truncate(str = "", n = 200) {
  return str.length <= n ? str : str.slice(0, n) + "…";
}

const logoutBtn = document.getElementById("logoutBtn");

if (authToken) {
  logoutBtn?.classList.remove("hidden"); // show when logged in
} else {
  logoutBtn?.classList.add("hidden"); // hide when logged out
}
