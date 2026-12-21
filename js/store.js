// 저장소.
// Firebase 설정이 있으면 Firestore(휴대폰·PC 연동), 없으면 이 기기의 localStorage(연습 모드)를 씁니다.
// 모음(col)은 'orders'(주문), 'products'(상품 이름), 'productPhotos'(상품 사진) 세 가지입니다.
// 사진은 크기가 커서 상품 이름과 따로 두고, 화면에 보일 때만 getOne 으로 하나씩 가져옵니다.
// 두 저장소는 같은 모양의 함수를 내놓습니다:
//   onAuth(cb), login(email, pw), loginWithGoogle(), logout(),
//   setAutoLogin(on), sendVerifyMail(), checkVerified(),
//   subscribe(col, cb, onError), getOne(col, id, { fresh }), newId(col), save(col, id, data), remove(col, id)

import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/12.0.0/';

export const isConfigured = Boolean(
  firebaseConfig && firebaseConfig.apiKey && !firebaseConfig.apiKey.includes('여기에')
);

export function createStore() {
  return isConfigured ? createFirebaseStore() : Promise.resolve(createDemoStore());
}

async function createFirebaseStore() {
  const [appMod, authMod, fs] = await Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js'),
  ]);

  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);

  // 기기 안에도 사본을 둬서, 인터넷이 끊겨도 보고 적을 수 있게 합니다.
  let db;
  try {
    db = fs.initializeFirestore(app, {
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
    });
  } catch (e) {
    console.warn('오프라인 저장을 켜지 못했습니다:', e);
    db = fs.getFirestore(app);
  }
  const colRef = (col) => fs.collection(db, col);
  auth.languageCode = 'ko';   // 확인 메일을 한글로 보냅니다.

  // 로그인 정보를 새로 받아, 이메일 확인이 끝났는지 봅니다. 보안 규칙은 이 로그인 정보(토큰)를 보고 판단합니다.
  async function refreshVerified(u) {
    await u.reload();
    if (u.emailVerified) await u.getIdToken(true);
    return u.emailVerified;
  }

  let authSeq = 0;

  return {
    demo: false,
    onAuth(cb) {
      return authMod.onAuthStateChanged(auth, async (u) => {
        const seq = ++authSeq;
        // 이메일 확인은 끝났는데 로그인 정보가 옛것이면(최대 1시간) 새로 받고 시작합니다.
        if (u && u.emailVerified && u.providerData.some((p) => p.providerId === 'password')) {
          try {
            const t = await u.getIdTokenResult();
            if (!t.claims.email_verified) await u.getIdToken(true);
          } catch (e) { console.warn('로그인 정보를 새로 받지 못했습니다:', e); }
          if (seq !== authSeq) return;   // 그사이 나갔거나 다른 계정으로 들어옴
        }
        cb(u ? { email: u.email, verified: u.emailVerified } : null);
      });
    },
    // 켜짐: 창을 닫아도 로그인 유지 / 꺼짐: 창을 닫으면 로그아웃
    setAutoLogin(on) {
      return authMod.setPersistence(auth, on ? authMod.indexedDBLocalPersistence : authMod.browserSessionPersistence);
    },
    sendVerifyMail() {
      return authMod.sendEmailVerification(auth.currentUser, { url: location.origin + location.pathname });
    },
    checkVerified() {
      return auth.currentUser ? refreshVerified(auth.currentUser) : Promise.resolve(false);
    },
    login(email, password) {
      return authMod.signInWithEmailAndPassword(auth, email, password);
    },
    loginWithGoogle() {
      const provider = new authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      // GitHub Pages 에서는 '새 창' 방식만 안정적으로 동작합니다(주소 이동 방식은 요즘 브라우저에서 막힘).
      return authMod.signInWithPopup(auth, provider);
    },
    logout() {
      return authMod.signOut(auth);
    },
    subscribe(col, cb, onError) {
      return fs.onSnapshot(
        colRef(col),
        { includeMetadataChanges: true },
        (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data(), _pending: d.metadata.hasPendingWrites }))),
        onError
      );
    },
    // 기기에 보관된 것이 있으면 그것을, 없으면(또는 fresh 면) 인터넷에서 가져옵니다.
    async getOne(col, id, { fresh = false } = {}) {
      const ref = fs.doc(colRef(col), id);
      if (!fresh) {
        try {
          const c = await fs.getDocFromCache(ref);
          if (c.exists()) return { id, ...c.data() };
        } catch { /* 기기에 없음 */ }
      }
      const snap = await fs.getDoc(ref);
      return snap.exists() ? { id, ...snap.data() } : null;
    },
    newId(col) {
      return fs.doc(colRef(col)).id;
    },
    save(col, id, data) {
      return fs.setDoc(fs.doc(colRef(col), id), { ...data, updatedAt: Date.now() }, { merge: true });
    },
    remove(col, id) {
      return fs.deleteDoc(fs.doc(colRef(col), id));
    },
  };
}

function createDemoStore() {
  const key = (col) => `pulip-${col}-demo`;
  const listeners = new Map(); // col → Set(cb)
  const read = (col) => {
    try { return JSON.parse(localStorage.getItem(key(col))) || {}; } catch { return {}; }
  };
  const emit = (col) => {
    const list = Object.entries(read(col)).map(([id, v]) => ({ id, ...v }));
    (listeners.get(col) || new Set()).forEach((cb) => cb(list));
  };
  const write = (col, all) => {
    localStorage.setItem(key(col), JSON.stringify(all));
    emit(col);
  };
  // 다른 탭에서 바뀐 것도 반영
  window.addEventListener('storage', (e) => {
    for (const col of listeners.keys()) if (e.key === key(col)) emit(col);
  });

  return {
    demo: true,
    onAuth(cb) { cb({ email: '연습', verified: true }); return () => {}; },
    setAutoLogin() { return Promise.resolve(); },
    sendVerifyMail() { return Promise.resolve(); },
    checkVerified() { return Promise.resolve(true); },
    login() { return Promise.resolve(); },
    loginWithGoogle() { return Promise.resolve(); },
    logout() { return Promise.resolve(); },
    subscribe(col, cb) {
      if (!listeners.has(col)) listeners.set(col, new Set());
      listeners.get(col).add(cb);
      setTimeout(() => emit(col), 0);
      return () => listeners.get(col).delete(cb);
    },
    getOne(col, id) {
      const v = read(col)[id];
      return Promise.resolve(v ? { id, ...v } : null);
    },
    newId() {
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    },
    save(col, id, data) {
      const all = read(col);
      all[id] = { ...(all[id] || {}), ...data, updatedAt: Date.now() };
      try {
        write(col, all);
      } catch (e) {
        return Promise.reject(Object.assign(new Error('연습 모드 저장 공간이 꽉 찼습니다'), { code: 'quota' }));
      }
      return Promise.resolve();
    },
    remove(col, id) {
      const all = read(col);
      delete all[id];
      write(col, all);
      return Promise.resolve();
    },
  };
}
