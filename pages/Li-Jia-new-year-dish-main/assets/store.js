var Store = {
    // Firebase Config
    db: null,
    products: [],
    currentYear: 2026,
    legacyYear: 2026,

    // Methods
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
            if (!window.firebase) {
                // simple retry mechanism if module loading is slow
                await new Promise(resolve => setTimeout(resolve, 500));
            }

            const { initializeApp, getFirestore, collection, getDocs } = window.firebase;

            const app = initializeApp(firebaseConfig);
            this.db = getFirestore(app);

            // Conditional Auth Init (Only if SDK loaded)
            if (window.firebase.getAuth) {
                const { getAuth } = window.firebase;
                this.auth = getAuth(app);
            }

            // Load the selected year before fetching its menu.
            await this.getAvailableYears();
            await this.loadProducts(this.currentYear);
            console.log('Firebase connected successfully.');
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
            return this.products;
        } catch (e) {
            console.error("Error loading products:", e);
            return [];
        }
    },

    async getProducts() {
        if (!this.products || this.products.length === 0) {
            await this.loadProducts();
        }
        return this.products;
    },

    async getAvailableYears() {
        const { collection, getDocs, doc, getDoc } = window.firebase;
        const years = new Set([this.legacyYear, this.currentYear]);
        const productDocs = await getDocs(collection(this.db, "products"));
        productDocs.forEach(d => years.add(Number(d.data().year || this.legacyYear)));
        try {
            const configSnap = await getDoc(doc(this.db, "settings", "years"));
            if (configSnap.exists()) {
                const data = configSnap.data();
                if (Array.isArray(data.years)) data.years.forEach(y => years.add(Number(y)));
                if (data.currentYear) this.currentYear = Number(data.currentYear);
            }
        } catch (error) {
            console.warn("Year settings unavailable; using locally available years.", error);
        }
        return [...years].filter(Number.isFinite).sort((a, b) => b - a);
    },

    async setCurrentYear(year) {
        this.currentYear = Number(year);
        const { doc, setDoc } = window.firebase;
        await setDoc(doc(this.db, "settings", "years"), { currentYear: this.currentYear }, { merge: true });
        await this.loadProducts(this.currentYear);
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
        const { doc, getDoc, setDoc } = window.firebase;
        const ref = doc(this.db, "settings", "years");
        const snap = await getDoc(ref);
        const current = snap.exists() ? snap.data() : {};
        const deadlines = { ...(current.deadlines || {}), [String(year)]: data.deadlineText };
        await setDoc(ref, { deadlines }, { merge: true });
    },

    async createYear(year, copyProducts = false) {
        year = Number(year);
        if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error("年份格式不正確");
        const { collection, addDoc, doc, setDoc } = window.firebase;
        const sourceProducts = copyProducts ? [...this.products] : [];
        const existingYears = await this.getAvailableYears();
        if (existingYears.includes(year)) throw new Error("這個年度已經存在");
        for (const product of sourceProducts) {
            const { _id, year: oldYear, ...data } = product;
            await addDoc(collection(this.db, "products"), { ...data, year, isSoldOut: false });
        }
        await setDoc(doc(this.db, "settings", "years"), {
            currentYear: year,
            years: [...new Set([...existingYears, year])]
        }, { merge: true });
        this.currentYear = year;
        await this.loadProducts(year);
        return sourceProducts.length;
    },

    async getOrders() {
        try {
            const { collection, getDocs } = window.firebase;
            const querySnapshot = await getDocs(collection(this.db, "orders"));
            const orders = [];
            querySnapshot.forEach((doc) => {
                const order = { id: doc.id, ...doc.data() };
                if (Number(order.year || this.legacyYear) === Number(this.currentYear)) orders.push(order);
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
                orders.push({ id: doc.id, ...doc.data() });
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
            const { collection, setDoc, doc, runTransaction, getDocs, query, where, limit } = window.firebase;

            if (!runTransaction) {
                alert("系統核心元件 (runTransaction) 未載入，請嘗試按 Ctrl+Shift+R 強制重新整理網頁。");
                throw new Error("Firebase runTransaction import missing. Clear cache.");
            }

            // 0. Pre-check: Duplicate Order (Removed per request)
            // const dupQ = query(...)
            // const dupSnap = await getDocs(dupQ);
            // if (!dupSnap.empty) throw new Error("DUPLICATE_ORDER_FOUND");

            const counterRef = doc(this.db, "settings", "orderCounter");

            let finalId = '';

            await runTransaction(this.db, async (transaction) => {
                // 1. Parallel Reads: Settings, Counter, and Products (1 RTT)
                const settingsRef = doc(this.db, "settings", "system");
                const itemsToCheck = orderData.items.filter(item => item._id);
                const productRefs = itemsToCheck.map(item => doc(this.db, "products", item._id));

                // Bundle all reads into a single Promise.all
                const [settingsDoc, counterDoc, ...productDocs] = await Promise.all([
                    transaction.get(settingsRef),
                    transaction.get(counterRef),
                    ...productRefs.map(ref => transaction.get(ref))
                ]);

                // 2. Logic Checks
                if (settingsDoc.exists() && settingsDoc.data().isOrderingOpen === false) {
                    throw new Error("ORDERING_CLOSED");
                }

                // Check Stock
                productDocs.forEach((doc, index) => {
                    if (doc.exists() && doc.data().isSoldOut === true) {
                        throw new Error(`PRODUCT_SOLD_OUT: ${itemsToCheck[index].name}`);
                    }
                });

                let nextNum = 1;
                let finalIdToUse = '';
                let currentCounterVal = counterDoc.exists() ? (counterDoc.data().current || 0) : 0;

                if (orderData.customId && orderData.customId.length > 0) {
                    // Manual ID Logic
                    finalIdToUse = orderData.customId;

                    // Note: We removed the explicit "transaction.get" check here because
                    // unauthenticated users (guests) cannot read orders, causing a Permission Denied error.
                    // Instead, we rely on Firestore Security Rules:
                    // If the doc exists, 'set' acts as 'update'. Rules should block 'update' for guests.
                    // If the doc is new, 'set' acts as 'create'. Rules should allow 'create'.

                    // Optional: Try to update counter if custom ID is a pure "A+Number" format and is greater than current
                    if (finalIdToUse.startsWith('A')) {
                        const numPart = parseInt(finalIdToUse.substring(1));
                        if (!isNaN(numPart) && numPart > currentCounterVal) {
                            transaction.set(counterRef, { current: numPart }, { merge: true });
                        }
                    }

                } else {
                    // Auto-Generate Logic
                    if (!counterDoc.exists()) {
                        try {
                            const allOrders = await getDocs(collection(this.db, "orders"));
                            if (!allOrders.empty) {
                                const existingNums = allOrders.docs
                                    .map(d => d.data().id)
                                    .filter(id => typeof id === 'string' && id.startsWith('A'))
                                    .map(id => parseInt(id.substring(1)))
                                    .filter(n => !isNaN(n));

                                if (existingNums.length > 0) {
                                    currentCounterVal = Math.max(...existingNums);
                                }
                            }
                        } catch (e) {
                            console.warn("Fallback init failed");
                        }
                    }

                    nextNum = currentCounterVal + 1;
                    finalIdToUse = `A${nextNum}`;

                    // Update Counter
                    transaction.set(counterRef, { current: nextNum }, { merge: true });
                }

                finalId = finalIdToUse;

                const finalData = {
                    ...orderData,
                    year: this.currentYear,
                    id: finalIdToUse,
                    status: 'processing',
                    paymentStatus: 'unpaid',
                    createdAt: new Date().toISOString()
                };

                // 3. Create Order
                transaction.set(doc(this.db, "orders", finalIdToUse), finalData);
            });

            const orderResult = { id: finalId, ...orderData };

            return orderResult;

        } catch (e) {
            console.error("Error adding order transaction: ", e);
            // Don't alert if it's the specific lock error (handled by app.js)
            if (!e.message.includes("ORDERING_CLOSED") && !e.message.includes("PRODUCT_SOLD_OUT") && !e.message.includes("DUPLICATE_ORDER_FOUND") && !e.message.includes("訂單編號重複")) {
                alert("下單失敗，請稍後再試。原因: " + (e.message || "未知錯誤"));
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
            await updateDoc(ref, data);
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

    async changeOrderId(oldId, newId, data) {
        try {
            const { runTransaction, doc } = window.firebase;

            if (!runTransaction) {
                alert("系統核心元件 (runTransaction) 未載入！\n\n請按 Ctrl + Shift + R 強制重新整理網頁，以更新系統設定。");
                throw new Error("runTransaction missing - Refresh Required");
            }

            await runTransaction(this.db, async (transaction) => {
                const newRef = doc(this.db, "orders", newId);
                const oldRef = doc(this.db, "orders", oldId);

                // Check if new ID exists
                const newDoc = await transaction.get(newRef);
                if (newDoc.exists()) {
                    throw new Error("NEW_ID_EXISTS");
                }

                // Create new, delete old
                transaction.set(newRef, { ...data, id: newId });
                transaction.delete(oldRef);
            });
            return true;
        } catch (e) {
            console.error("Change Order ID Error:", e);
            throw e;
        }
    }
};
