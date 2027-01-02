var Store = {
    // Firebase Config
    db: null,
    products: [],
    productsLoadedYear: null,
    currentYear: 2026,
    orderingYear: 2026,
    legacyYear: 2026,

    escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    getOrderDocId(orderId, year = this.currentYear) {
        const cleanId = String(orderId ?? '').trim();
        if (!cleanId) return '';
        const y = Number(year || this.legacyYear);
        return y === Number(this.legacyYear) ? cleanId : `${y}-${cleanId}`;
    },

    // Methods
    async waitForFirebase(timeoutMs = 5000) {
        const start = Date.now();
        while (!window.firebase && Date.now() - start < timeoutMs) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (!window.firebase) throw new Error('Firebase SDK 載入逾時');
    },

    async init() {
        console.log('Store initializing with Firebase...');

        const firebaseConfig = {
            apiKey: "AIzaSyACTdWMWn5o8JHa2OlV4jmS-T0ZR_MJawY",
            authDomain: "li-family-dishes.firebaseapp.com",
            projectId: "li-family-dishes",
            storageBucket: "li-family-dishes.firebasestorage.app",
            messagingSenderId: "415624599544",
            appId: "1:415624599544:web:9b7507f808cfe730a0a80d",
            measurementId: "G-DPWF4XPMTG"
        };

        try {
            // Wait for firebase to be loaded from module script
            await this.waitForFirebase();

            const { initializeApp, getFirestore } = window.firebase;

            const app = initializeApp(firebaseConfig);
            this.db = getFirestore(app);

            // Conditional Auth Init (Only if SDK loaded)
            if (window.firebase.getAuth) {
                const { getAuth } = window.firebase;
                this.auth = getAuth(app);
            }

            // Load the pinned ordering year before fetching its menu.
            await this.getAvailableYears();
            this.currentYear = this.orderingYear;
            await this.loadProducts(this.currentYear);
            console.log('Firebase connected successfully. Ordering year:', this.orderingYear);
        } catch (e) {
            console.error('Firebase Initialization Error:', e);
            alert('連線到資料庫失敗，請檢查網路連線。');
        }
    },

    // Auth Methods
    async login(email, password) {
        if (!this.auth) throw new Error("Auth module not loaded");
        try {
            const { signInWithEmailAndPassword } = window.firebase;
            const userCredential = await signInWithEmailAndPassword(this.auth, email, password);
            return userCredential.user;
        } catch (error) {
            console.error("Login failed:", error);
            throw error;
        }
    },

    async logout() {
        try {
            const { signOut } = window.firebase;
            await signOut(this.auth);
        } catch (error) {
            console.error("Logout failed:", error);
        }
    },

    monitorAuth(callback) {
        const { onAuthStateChanged } = window.firebase;
        onAuthStateChanged(this.auth, (user) => {
            callback(user);
        });
    },

    async loadProducts(year = this.currentYear) {
        try {
            const { collection, getDocs, addDoc } = window.firebase;
            const querySnapshot = await getDocs(collection(this.db, "products"));

            this.products = [];
            if (!querySnapshot.empty) {
                querySnapshot.forEach((doc) => {
                    const product = { _id: doc.id, ...doc.data() };
                    if (Number(product.year || this.legacyYear) === Number(year)) this.products.push(product);
                });
                // Sort by id if available
                this.products.sort((a, b) => a.id - b.id);
            } else {
                console.log("No products found in DB.");
            }
            this.productsLoadedYear = Number(year);
            return this.products;
        } catch (e) {
            console.error("Error loading products:", e);
            return [];
        }
    },

    async getAllProducts() {
        const { collection, getDocs } = window.firebase;
        const querySnapshot = await getDocs(collection(this.db, "products"));
        const all = [];
        querySnapshot.forEach((doc) => {
            all.push({ _id: doc.id, ...doc.data() });
        });
        return all;
    },

    async getProducts() {
        if (this.productsLoadedYear !== Number(this.currentYear)) {
            await this.loadProducts(this.currentYear);
        }
        return this.products;
    },

    async getAvailableYears() {
        const { collection, getDocs, doc, getDoc } = window.firebase;
        const years = new Set([this.legacyYear, this.currentYear, this.orderingYear]);
        const productDocs = await getDocs(collection(this.db, "products"));
        productDocs.forEach(d => years.add(Number(d.data().year || this.legacyYear)));
        try {
            const configSnap = await getDoc(doc(this.db, "settings", "years"));
            if (configSnap.exists()) {
                const data = configSnap.data();
                if (Array.isArray(data.years)) data.years.forEach(y => years.add(Number(y)));
                const pinnedYear = Number(data.orderingYear || data.currentYear);
                if (Number.isFinite(pinnedYear) && pinnedYear > 0) {
                    this.orderingYear = pinnedYear;
                    years.add(pinnedYear);
                }
            }
        } catch (error) {
            console.warn("Year settings unavailable; using locally available years.", error);
        }
        return [...years].filter(Number.isFinite).sort((a, b) => b - a);
    },

    async setViewYear(year) {
        this.currentYear = Number(year);
        await this.loadProducts(this.currentYear);
    },

    async setCurrentYear(year) {
        await this.setViewYear(year);
    },

    async setOrderingYear(year) {
        const y = Number(year);
        if (!Number.isInteger(y) || y < 1900 || y > 2200) throw new Error("年份格式不正確");
        const { doc, setDoc } = window.firebase;
        await setDoc(doc(this.db, "settings", "years"), {
            orderingYear: y,
            currentYear: y
        }, { merge: true });
        this.orderingYear = y;
    },

    async getYearSettings(year = this.currentYear) {
        const { doc, getDoc } = window.firebase;
        try {
            const snap = await getDoc(doc(this.db, "settings", "years"));
            const deadlines = snap.exists() ? (snap.data().deadlines || {}) : {};
            return { deadlineText: deadlines[String(year)] || "國曆 2 月 7 日 / 農曆 12 月 20 日" };
        } catch (error) {
            console.error("Get Year Settings Error:", error);
            return { deadlineText: "國曆 2 月 7 日 / 農曆 12 月 20 日" };
        }
    },

    async updateYearSettings(year, data) {
        const { doc, setDoc } = window.firebase;
        const ref = doc(this.db, "settings", "years");
        await setDoc(ref, { deadlines: { [String(year)]: data.deadlineText } }, { merge: true });
    },

    async getYearsConfig() {
        const { doc, getDoc } = window.firebase;
        const snap = await getDoc(doc(this.db, "settings", "years"));
        return snap.exists() ? snap.data() : null;
    },

    async createYear(year, copyProducts = false) {
        year = Number(year);
        if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error("年份格式不正確");
        const { collection, addDoc, doc, setDoc } = window.firebase;
        if (this.productsLoadedYear !== Number(this.currentYear)) {
            await this.loadProducts(this.currentYear);
        }
        const sourceProducts = copyProducts ? [...this.products] : [];
        const existingYears = await this.getAvailableYears();
        if (existingYears.includes(year)) throw new Error("這個年度已經存在");
        for (const product of sourceProducts) {
            const { _id, year: oldYear, ...data } = product;
            await addDoc(collection(this.db, "products"), { ...data, year, isSoldOut: false });
        }
        await setDoc(doc(this.db, "settings", "years"), {
            orderingYear: this.orderingYear,
            currentYear: this.orderingYear,
            years: [...new Set([...existingYears, year])]
        }, { merge: true });
        this.currentYear = year;
        await this.loadProducts(year);
        return sourceProducts.length;
    },

    async getOrders(year = this.currentYear) {
        try {
            const { collection, getDocs } = window.firebase;
            const querySnapshot = await getDocs(collection(this.db, "orders"));
            const orders = [];
            querySnapshot.forEach((doc) => {
                const data = doc.data();
                const order = { ...data, _docId: doc.id, id: data.id || doc.id };
                if (year === 'all' || Number(order.year || this.legacyYear) === Number(year)) orders.push(order);
            });
            // Client-side sort by date (newest first)
            return orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        } catch (e) {
            console.error("Error getting orders: ", e);
            return [];
        }
    },

    // New Secure Query Method
    async findOrdersByPhone(phone) {
        try {
            const { collection, getDocs, query, where, limit } = window.firebase;
            if (!query || !where) throw new Error("Firebase Query features not loaded");

            // Secure Query: Limit to 5 results to match Security Rules
            const q = query(collection(this.db, "orders"), where("phone", "==", phone), limit(5));
            const querySnapshot = await getDocs(q);

            const orders = [];
            querySnapshot.forEach((doc) => {
                const data = doc.data();
                orders.push({ ...data, _docId: doc.id, id: data.id || doc.id });
            });

            // Sort local
            return orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        } catch (e) {
            console.error("Error searching orders by phone: ", e);
            throw e;
        }
    },

    async addOrder(orderData) {
        try {
            const { doc, runTransaction } = window.firebase;

            if (!runTransaction) {
                alert("系統核心元件 (runTransaction) 未載入，請嘗試按 Ctrl+Shift+R 強制重新整理網頁。");
                throw new Error("Firebase runTransaction import missing. Clear cache.");
            }

            // Ensure persisted Firebase Auth session is restored before reading currentUser
            if (this.auth && typeof this.auth.authStateReady === 'function') {
                await this.auth.authStateReady();
            }

            const counterRef = doc(this.db, "settings", "orderCounter");
            const normalizedCustomId = orderData.customId
                ? String(orderData.customId).trim().toUpperCase()
                : '';

            let finalId = '';
            let finalDocId = '';

            await runTransaction(this.db, async (transaction) => {
                // 1. Parallel Reads: Settings, Counter, and Products (1 RTT)
                const settingsRef = doc(this.db, "settings", "system");
                const itemsToCheck = (orderData.items || []).filter(item => item._id);
                const productRefs = itemsToCheck.map(item => doc(this.db, "products", item._id));

                // Bundle all reads into a single Promise.all
                const currentUser = this.auth && this.auth.currentUser;
                const customDocId = normalizedCustomId
                    ? this.getOrderDocId(normalizedCustomId, this.currentYear)
                    : null;
                const customOrderRef = customDocId
                    ? doc(this.db, "orders", customDocId)
                    : null;
                const [settingsDoc, counterDoc, customOrderDoc, ...productDocs] = await Promise.all([
                    transaction.get(settingsRef),
                    transaction.get(counterRef),
                    currentUser && customOrderRef ? transaction.get(customOrderRef) : Promise.resolve(null),
                    ...productRefs.map(ref => transaction.get(ref))
                ]);

                // 2. Logic Checks
                if (settingsDoc.exists() && settingsDoc.data().isOrderingOpen === false) {
                    throw new Error("ORDERING_CLOSED");
                }

                // Check Stock
                productDocs.forEach((pDoc, index) => {
                    if (pDoc.exists() && pDoc.data().isSoldOut === true) {
                        throw new Error(`PRODUCT_SOLD_OUT: ${itemsToCheck[index].name}`);
                    }
                });

                let nextNum = 1;
                let finalIdToUse = '';
                let targetDocId = '';
                let currentCounterVal = counterDoc.exists() ? (counterDoc.data().current || 0) : 0;

                if (normalizedCustomId) {
                    // Manual ID Logic (per-year doc ID avoids cross-year collisions while preserving 2026 legacy IDs)
                    finalIdToUse = normalizedCustomId;
                    targetDocId = customDocId;
                    if (customOrderDoc && customOrderDoc.exists()) throw new Error("DUPLICATE_ORDER_FOUND");
                } else {
                    // Auto-Generate Logic (avoid non-transactional collection scans inside transaction)
                    nextNum = currentCounterVal + 1;
                    finalIdToUse = `A${nextNum}`;
                    targetDocId = this.getOrderDocId(finalIdToUse, this.currentYear);
                }

                // Authenticated admins can read the destination document, so explicitly
                // reject duplicate IDs before any transaction writes. Guest updates are
                // rejected by the Firestore create/update rules.
                if (currentUser && !customOrderRef) {
                    const targetDoc = await transaction.get(doc(this.db, "orders", targetDocId));
                    if (targetDoc.exists()) throw new Error("DUPLICATE_ORDER_FOUND");
                }
                if (!normalizedCustomId && (!counterDoc.exists() || nextNum > currentCounterVal)) {
                    transaction.set(counterRef, { current: nextNum }, { merge: true });
                } else if (normalizedCustomId && /^A\d+$/.test(finalIdToUse)) {
                    const numPart = parseInt(finalIdToUse.substring(1), 10);
                    if (!isNaN(numPart) && numPart > currentCounterVal) {
                        transaction.set(counterRef, { current: numPart }, { merge: true });
                    }
                }

                finalId = finalIdToUse;
                finalDocId = targetDocId;

                const finalData = {
                    ...orderData,
                    customId: normalizedCustomId || finalIdToUse,
                    year: this.currentYear,
                    id: finalIdToUse,
                    status: 'processing',
                    paymentStatus: 'unpaid',
                    createdAt: new Date().toISOString()
                };
                delete finalData._docId;

                // 3. Create Order
                transaction.set(doc(this.db, "orders", targetDocId), finalData);
            });

            return { ...orderData, _docId: finalDocId, id: finalId, year: this.currentYear };

        } catch (e) {
            console.error("Error adding order transaction: ", e);
            const msg = e && e.message ? String(e.message) : '';
            if (e && e.code === 'permission-denied' && orderData.customId) {
                const duplicateError = new Error("ORDER_ID_UNAVAILABLE");
                duplicateError.cause = e;
                throw duplicateError;
            }
            // Don't alert if it's the specific lock error (handled by app.js)
            if (!msg.includes("ORDERING_CLOSED") && !msg.includes("PRODUCT_SOLD_OUT") && !msg.includes("DUPLICATE_ORDER_FOUND") && !msg.includes("訂單編號重複")) {
                alert("下單失敗，請稍後再試。原因: " + (msg || "未知錯誤"));
            }
            throw e;
        }
    },

    // Admin Helper: Sync Counter (Run when Admin Logs in)
    async syncOrderCounter() {
        try {
            const { collection, getDocs, doc, setDoc } = window.firebase;

            // Check if counter exists first
            const counterRef = doc(this.db, "settings", "orderCounter");
            // We just overwrite it based on max found to be safe

            console.log("Syncing Order Counter...");
            const allOrders = await getDocs(collection(this.db, "orders"));

            // if (allOrders.empty) return; // FIX: Don't return, allow reset to 0

            const existingNums = allOrders.docs
                .map(d => d.data().id)
                .filter(id => typeof id === 'string' && id.startsWith('A'))
                .map(id => parseInt(id.substring(1)))
                .filter(n => !isNaN(n));

            let maxNum = 0;
            if (existingNums.length > 0) {
                maxNum = Math.max(...existingNums);
            }

            // Update Counter to Max found
            await setDoc(counterRef, { current: maxNum }, { merge: true });
            console.log("Order Counter Synced to:", maxNum);

        } catch (e) {
            console.error("Failed to sync counter (Are you Admin?):", e);
        }
    },

    async addProduct(productData) {
        try {
            const { collection, addDoc } = window.firebase;

            // Fix: ensure products is loaded
            if (!this.products) await this.loadProducts();

            // Get max ID safe logic
            const maxId = this.products.length > 0
                ? Math.max(...this.products.map(p => Number(p.id) || 0))
                : 0;

            const newProduct = { ...productData, year: this.currentYear, id: maxId + 1 };

            await addDoc(collection(this.db, "products"), newProduct);
            await this.loadProducts(); // Reload to get new list
            return true;
        } catch (e) {
            console.error("Add Product Error:", e);
            throw e;
        }
    },

    async updateProduct(docId, productData) {
        try {
            const { doc, updateDoc } = window.firebase;
            const ref = doc(this.db, "products", docId);
            await updateDoc(ref, productData);
            await this.loadProducts();
            return true;
        } catch (e) {
            console.error("Update Product Error:", e);
            throw e;
        }
    },

    async deleteProduct(docId) {
        try {
            const { doc, deleteDoc } = window.firebase;
            if (deleteDoc) {
                await deleteDoc(doc(this.db, "products", docId));
                await this.loadProducts();
                return true;
            } else {
                alert("刪除功能尚未啟用 (Missing SDK import)");
                return false;
            }
        } catch (e) {
            console.error("Delete Product Error:", e);
            throw e;
        }
    },

    formatCurrency(num) {
        return 'NT$ ' + num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    },

    formatDate(isoString) {
        const date = new Date(isoString);
        return date.toLocaleString('zh-TW', { hour12: false });
    },

    // System Settings
    async getSystemSettings() {
        try {
            const { doc, getDoc, setDoc } = window.firebase;
            const ref = doc(this.db, "settings", "system");
            const snap = await getDoc(ref);

            if (snap.exists()) {
                return snap.data();
            } else {
                // Initialize default if missing
                const defaultSettings = { isOrderingOpen: true };
                await setDoc(ref, defaultSettings);
                return defaultSettings;
            }
        } catch (e) {
            console.error("Get Settings Error:", e);
            return { isOrderingOpen: true }; // Fallback
        }
    },

    async updateOrder(docId, data) {
        try {
            const { doc, updateDoc } = window.firebase;
            const ref = doc(this.db, "orders", docId);
            const cleanData = { ...data };
            delete cleanData._docId;
            await updateDoc(ref, cleanData);
            return true;
        } catch (e) {
            console.error("Update Order Error:", e);
            throw e;
        }
    },

    async updateSystemSettings(data) {
        try {
            const { doc, setDoc } = window.firebase;
            const ref = doc(this.db, "settings", "system");
            // Use setDoc with merge:true so it creates the doc if it doesn't exist
            await setDoc(ref, data, { merge: true });
            return true;
        } catch (e) {
            console.error("Update Settings Error:", e);
            throw e;
        }
    },

    async changeOrderId(oldDocId, newId, data) {
        try {
            const { runTransaction, doc } = window.firebase;

            if (!runTransaction) {
                alert("系統核心元件 (runTransaction) 未載入！\n\n請按 Ctrl + Shift + R 強制重新整理網頁，以更新系統設定。");
                throw new Error("runTransaction missing - Refresh Required");
            }

            const targetYear = Number(data.year || this.currentYear);
            const newDocId = this.getOrderDocId(newId, targetYear);
            const cleanData = { ...data };
            delete cleanData._docId;

            await runTransaction(this.db, async (transaction) => {
                const newRef = doc(this.db, "orders", newDocId);
                const oldRef = doc(this.db, "orders", oldDocId);

                // Check if new ID exists
                const newDoc = await transaction.get(newRef);
                if (newDoc.exists()) {
                    throw new Error("NEW_ID_EXISTS");
                }

                // Create new, delete old
                transaction.set(newRef, { ...cleanData, id: newId, customId: newId, year: targetYear });
                transaction.delete(oldRef);
            });
            return newDocId;
        } catch (e) {
            console.error("Change Order ID Error:", e);
            throw e;
        }
    }
};
