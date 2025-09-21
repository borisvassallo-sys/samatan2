/* ND de la Garde – coordonnées (approx précises) */
const TARGET = {
  name: "Notre-Dame de la Garde",
  lat: 43.2841,
  lon: 5.3715
};

const els = {
  video: document.getElementById('camera'),
  startBtn: document.getElementById('startBtn'),
  switchCamBtn: document.getElementById('switchCamBtn'),
  installBtn: document.getElementById('installBtn'),
  distance: document.getElementById('distance'),
  heading: document.getElementById('heading'),
  subtitle: document.getElementById('subtitle'),
  targetContainer: document.getElementById('targetContainer'),
  targetDot: document.getElementById('targetDot'),
  err: document.getElementById('err')
};

let stream = null;
let usingFront = false;
let currentHeading = null; // en degrés
let watchId = null;
let currentPosition = null;
let deferredPrompt = null;

/* --- PWA install (Chrome/Android et iOS via A2HS natif) --- */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  els.installBtn.hidden = false;
});
els.installBtn.addEventListener('click', async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice; // résultat ignoré
    els.installBtn.hidden = true;
    deferredPrompt = null;
  }
});

/* --- Helpers géo --- */
function toRad(d){ return d * Math.PI / 180; }
function toDeg(r){ return r * 180 / Math.PI; }

function haversineDistance(lat1, lon1, lat2, lon2){
  const R = 6371000; // m
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c; // mètres
}

function initialBearing(lat1, lon1, lat2, lon2){
  const φ1 = toRad(lat1), φ2 = toRad(lat2);
  const λ1 = toRad(lon1), λ2 = toRad(lon2);
  const y = Math.sin(λ2-λ1) * Math.cos(φ2);
  const x = Math.cos(φ1)*Math.sin(φ2) - Math.sin(φ1)*Math.cos(φ2)*Math.cos(λ2-λ1);
  let brng = toDeg(Math.atan2(y, x));
  return (brng + 360) % 360; // 0..360
}

function formatDistance(m){
  if (m >= 1000) return (m/1000).toFixed(1) + " km";
  return Math.round(m) + " m";
}

/* --- UI erreurs --- */
function showError(msg){
  els.err.textContent = msg;
  els.err.hidden = false;
  setTimeout(()=>{ els.err.hidden = true; }, 6000);
}

/* --- Wikipedia (2 lignes max) --- */
async function loadWiki(){
  try {
    const url = "https://fr.wikipedia.org/api/rest_v1/page/summary/Notre-Dame_de_la_Garde_(Marseille)";
    const res = await fetch(url, { mode: 'cors', cache: 'force-cache' });
    const data = await res.json();
    const text = (data.extract || "").split(". ").slice(0,2).join(". ").trim();
    els.subtitle.textContent = text || "Basilique emblématique de Marseille.";
    // cache local pour hors-ligne
    localStorage.setItem('wiki_ndg', els.subtitle.textContent);
  } catch(e){
    const cached = localStorage.getItem('wiki_ndg');
    els.subtitle.textContent = cached || "Basilique emblématique de Marseille.";
  }
}

/* --- Capteurs orientation (iOS nécessite permission explicite) --- */
async function enableOrientation(){
  try{
    const supportsPermission = typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function';

    if (supportsPermission) {
      const state = await DeviceOrientationEvent.requestPermission();
      if (state !== 'granted') throw new Error("Permission boussole refusée");
    }
    window.addEventListener('deviceorientation', onOrientation, true);
  } catch(e){
    showError("Boussole indisponible ou refusée sur cet appareil.");
  }
}

/* Convertit l'orientation en cap (heading) 0..360 (approx) */
function onOrientation(evt){
  // iOS WebKit : evt.webkitCompassHeading si dispo
  let headingDeg = null;
  const wc = evt.webkitCompassHeading;
  if (typeof wc === 'number' && !Number.isNaN(wc)) {
    headingDeg = wc; // 0..360, 0 = Nord
  } else if (typeof evt.alpha === 'number') {
    // Fallback approximatif (alpha = rotation autour de l'axe z)
    // Sur certains Android, alpha = 0 face au Nord; on l'inverse pour se rapprocher d'un cap magnétique.
    headingDeg = (360 - evt.alpha) % 360;
  }

  if (headingDeg != null) {
    currentHeading = headingDeg;
    els.heading.textContent = headingDeg.toFixed(0);
    updateTargetOverlay();
  }
}

/* --- Géolocalisation (watch) --- */
function startGeolocation(){
  if (!('geolocation' in navigator)) {
    showError("Géolocalisation non disponible.");
    return;
  }
  try{
    watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 1000
    });
  } catch(e){
    showError("Erreur géolocalisation : " + e.message);
  }
}
function onPosition(pos){
  currentPosition = {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude
  };
  updateDistanceUI();
  updateTargetOverlay();
}
function onGeoError(err){
  showError("GPS : " + err.message);
}

/* --- Overlay logique : place le point au-dessus du monument --- */
function updateDistanceUI(){
  if (!currentPosition) return;
  const d = haversineDistance(currentPosition.lat, currentPosition.lon, TARGET.lat, TARGET.lon);
  els.distance.textContent = formatDistance(d);
}
function updateTargetOverlay(){
  if (!currentPosition || currentHeading == null) return;

  const bearingToTarget = initialBearing(currentPosition.lat, currentPosition.lon, TARGET.lat, TARGET.lon);
  const diff = angleDiff(currentHeading, bearingToTarget); // -180..+180

  // On mappe l'écart angulaire sur l'axe X de l'écran pour guider l'utilisateur.
  // Si diff≈0 → point au centre (au-dessus du monument).
  const maxVisual = 45; // degrés pour bord d'écran
  const clamped = Math.max(-maxVisual, Math.min(maxVisual, diff));
  const ratio = clamped / maxVisual; // -1..+1
  const offsetX = (window.innerWidth / 2) * ratio;

  const container = document.getElementById('targetContainer');
  container.style.left = `calc(50% + ${offsetX}px)`;

  // Feedback vertical léger (plus on est aligné, plus le point monte)
  const yLift =  - Math.max(0, 12 - Math.abs(diff)); // -12 à 0 px
  els.targetDot.style.transform = `translateY(${yLift}px)`;
}
function angleDiff(a, b){
  let d = (b - a + 540) % 360 - 180;
  return d; // -180..+180
}

/* --- Caméra --- */
async function startCamera(front=false){
  stopCamera();
  usingFront = front;

  const constraints = {
    audio: false,
    video: {
      facingMode: front ? 'user' : { ideal: 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1080 }
    }
  };

  try{
    // iOS requiert un geste utilisateur; on est dans le handler du bouton Start
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch(e){
    // Fallback : tenter deviceId d'une caméra arrière si dispo
    try{
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices.filter(d => d.kind === 'videoinput');
      const back = videos.find(d => /back|rear|environment/i.test(d.label)) || videos[0];
      if (!back) throw e;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: back.deviceId } }, audio: false
      });
    } catch(e2){
      showError("Impossible d'accéder à la caméra : " + (e2.message || e.message));
      throw e2;
    }
  }

  els.video.srcObject = stream;
  els.video.play().catch(()=>{}); // iOS: muted+playsinline OK

  els.switchCamBtn.disabled = false;
  els.switchCamBtn.textContent = usingFront ? "Caméra arrière" : "Caméra avant";
}

function stopCamera(){
  if (stream){
    for (const t of stream.getTracks()) t.stop();
    stream = null;
  }
}

/* --- Actions UI --- */
els.startBtn.addEventListener('click', async () => {
  els.startBtn.disabled = true;
  try{
    await startCamera(false); // arrière par défaut
    await enableOrientation();
    startGeolocation();
    await loadWiki();
  } catch(e){
    // déjà affiché via showError si besoin
  } finally {
    // on masque le bouton si tout va bien
    els.startBtn.remove();
  }
});

els.switchCamBtn.addEventListener('click', async () => {
  els.switchCamBtn.disabled = true;
  try{
    await startCamera(!usingFront);
  } finally {
    els.switchCamBtn.disabled = false;
  }
});

/* --- SW registration (no-op dans StackBlitz, OK en prod) --- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(()=>{ /* silencieux en dev */ });
  });
}

/* --- Nettoyage --- */
window.addEventListener('beforeunload', () => {
  stopCamera();
  if (watchId) navigator.geolocation.clearWatch(watchId);
});