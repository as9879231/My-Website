/**
 * Admin Dashboard Logic
 */

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    // Mobile toggle
    const sidebarToggle = document.getElementById('sidebarToggle');
    if (sidebarToggle) sidebarToggle.addEventListener('click', toggleSidebar);

    // Search Listener
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', searchOrders);
    }

    await Store.init();

    // ID of overlay
    const overlay = document.getElementById('loginOverlay');

    // Monitor Auth State (Auto Login & Reload data once authenticated)
    if (Store.monitorAuth) {
        Store.monitorAuth(async (user) => {
            if (user) {
                console.log("Admin logged in:", user.email);
                overlay.style.display = 'none';
                // Sync Counter automatically on login
                if (Store.syncOrderCounter) await Store.syncOrderCounter();
                await initializeYearSelector();
                const activeTab = TABS.find(tab => document.getElementById(`nav-${tab}`)?.classList.contains('active')) || 'orders';
                switchTab(activeTab);
            } else {
                console.log("No admin user.");
                overlay.style.display = 'flex';
            }
        });
    } else {
        await initializeYearSelector();
        switchTab('orders');
    }
});

function updateHeaderOrderingYearBadge() {
    const badge = document.getElementById('headerOrderingYearBadge');
    if (!badge) return;
    const isDifferent = Number(Store.currentYear) !== Number(Store.orderingYear);
    badge.classList.toggle('is-different', isDifferent);
    badge.innerText = isDifferent
        ? `⚠️ 前台固定：${Store.orderingYear} 年（目前檢視 ${Store.currentYear} 年）`
        : `📌 前台固定：${Store.orderingYear} 年`;
}

async function initializeYearSelector() {
    const select = document.getElementById('yearSelect');
    if (!select) return;
    const years = await Store.getAvailableYears();
    select.innerHTML = years.map(year => `<option value="${year}">${year} 年</option>`).join('');
    select.value = String(Store.currentYear);
    updateHeaderOrderingYearBadge();
    await Store.loadProducts(Store.currentYear);
}

async function changeYear(value) {
    selectedOrderIds.clear();
    orderSelectionMode = false;
    const sheetFilter = document.getElementById('sheetFilter');
    if (sheetFilter) sheetFilter.value = 'all';
    await Store.setViewYear(value);
    updateHeaderOrderingYearBadge();
    currentOrders = await Store.getOrders();
    const activeTab = TABS.find(tab => document.getElementById(`nav-${tab}`).classList.contains('active')) || 'orders';
    switchTab(activeTab);
}

async function createNewYear() {
    const input = prompt('要新增哪一年？例如 2027');
    if (!input) return;
    const year = Number(input.trim());
    const copy = confirm(`建立 ${year} 年年度資料？\n\n按「確定」會複製目前檢視年度的菜單到新年度（售完狀態會重設）。\n按「取消」會建立空白年度。\n\n（訂購頁面仍會固定在 ${Store.orderingYear} 年，不會自動切換。）`);
    try {
        const copied = await Store.createYear(year, copy);
        selectedOrderIds.clear();
        orderSelectionMode = false;
        const sheetFilter = document.getElementById('sheetFilter');
        if (sheetFilter) sheetFilter.value = 'all';
        currentOrders = await Store.getOrders();
        const select = document.getElementById('yearSelect');
        const years = await Store.getAvailableYears();
        select.innerHTML = years.map(item => `<option value="${item}">${item} 年</option>`).join('');
        select.value = String(year);
        updateHeaderOrderingYearBadge();
        alert(
            (copy ? `已建立 ${year} 年，複製 ${copied} 道菜色。` : `已建立 ${year} 年空白菜單。`) +
            `\n\n目前訂購頁面仍固定顯示 ${Store.orderingYear} 年；如需切換對外年度，請到「系統設定」調整。`
        );
        const activeTab = TABS.find(tab => document.getElementById(`nav-${tab}`).classList.contains('active')) || 'orders';
        switchTab(activeTab);
    } catch (error) {
        alert(error.message || '建立年度失敗');
    }
}

// Login Function (Global)
window.checkLogin = async function () {
    const email = document.getElementById('adminEmail').value;
    const password = document.getElementById('adminPassword').value;
    const errorDisplay = document.getElementById('loginError');

    if (!email || !password) {
        alert("請輸入管理員帳號密碼");
        return;
    }

    try {
        errorDisplay.style.display = 'none';
        await Store.login(email, password);
        // Success handled by monitorAuth callback above
    } catch (e) {
        errorDisplay.innerText = "登入失敗: " + (e.code === 'auth/invalid-credential' ? '帳號或密碼錯誤' : e.message);
        errorDisplay.style.display = 'block';
    }
};


// === Navigation ===
var TABS = ['orders', 'stats', 'menu', 'system'];

function switchTab(tabId) {
    // Update Nav
    TABS.forEach(t => document.getElementById(`nav-${t}`).classList.remove('active'));
    document.getElementById(`nav-${tabId}`).classList.add('active');

    // Update View
    const isOrdersTab = tabId === 'orders';
    document.body.classList.toggle('selection-mode-active', isOrdersTab && orderSelectionMode);
    const bulkToolbar = document.getElementById('bulkActionsToolbar');
    if (bulkToolbar && !isOrdersTab) bulkToolbar.classList.remove('visible');

    if (tabId === 'orders') {
        document.getElementById('ordersSection').style.display = 'block';
        document.getElementById('statsSection').classList.add('hidden');
        document.getElementById('menuSection').classList.add('hidden');
        document.getElementById('systemSection').classList.add('hidden');
        document.getElementById('pageTitle').innerText = '訂單管理';
        loadOrders();
    } else if (tabId === 'stats') {
        document.getElementById('ordersSection').style.display = 'none';
        document.getElementById('menuSection').classList.add('hidden');
        document.getElementById('systemSection').classList.add('hidden');
        document.getElementById('statsSection').classList.remove('hidden');
        document.getElementById('pageTitle').innerText = '廚房統計';
        loadStats();
    } else if (tabId === 'menu') {
        document.getElementById('ordersSection').style.display = 'none';
        document.getElementById('statsSection').classList.add('hidden');
        document.getElementById('systemSection').classList.add('hidden');
        document.getElementById('menuSection').classList.remove('hidden');
        document.getElementById('pageTitle').innerText = '菜單設定';
        loadMenuAdmin();
    } else if (tabId === 'system') {
        document.getElementById('ordersSection').style.display = 'none';
        document.getElementById('statsSection').classList.add('hidden');
        document.getElementById('menuSection').classList.add('hidden');
        document.getElementById('systemSection').classList.remove('hidden');
        document.getElementById('pageTitle').innerText = '系統設定';
        loadSystemSettings();
    }

    // Auto-close sidebar on mobile after selection
    const sidebar = document.querySelector('.sidebar');
    if (sidebar.classList.contains('active')) {
        sidebar.classList.remove('active');
        document.removeEventListener('click', closeSidebarOutside); // Cleanup listener
    }
}

// Toggle Sidebar
function toggleSidebar() {
    console.log("Toggle sidebar clicked");
    const sidebar = document.querySelector('.sidebar');
    sidebar.classList.toggle('active');

    // If opening, add listener to close when clicking outside
    if (sidebar.classList.contains('active')) {
        setTimeout(() => {
            document.addEventListener('click', closeSidebarOutside);
        }, 100);
    } else {
        document.removeEventListener('click', closeSidebarOutside);
    }
}

function closeSidebarOutside(e) {
    const sidebar = document.querySelector('.sidebar');
    const toggleBtn = document.getElementById('sidebarToggle');

    // If click is NOT on sidebar and NOT on toggle button
    if (!sidebar.contains(e.target) && !toggleBtn.contains(e.target)) {
        sidebar.classList.remove('active');
        document.removeEventListener('click', closeSidebarOutside);
    }
}


// === Order Management ===
var currentOrders = [];
const selectedOrderIds = new Set();
let orderSelectionMode = false;
let orderStatusFilter = 'all';

function setOrderStatusFilter(status) {
    orderStatusFilter = status || 'all';
    document.querySelectorAll('.status-filter-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.statusFilter === orderStatusFilter);
    });
    applyOrderFilters();
}

function updateOrderStatusCounts(orders) {
    const counts = { all: orders.length, processing: 0, confirmed: 0, completed: 0, cancelled: 0 };
    orders.forEach(o => {
        if (o.status === 'new' || o.status === 'processing') counts.processing++;
        else if (o.status === 'confirmed') counts.confirmed++;
        else if (o.status === 'completed') counts.completed++;
        else if (o.status === 'cancelled') counts.cancelled++;
    });
    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.innerText = val; };
    setText('countStatusAll', counts.all);
    setText('countStatusProcessing', counts.processing);
    setText('countStatusConfirmed', counts.confirmed);
    setText('countStatusCompleted', counts.completed);
    setText('countStatusCancelled', counts.cancelled);
}

function populateOrderSheetFilter(orders) {
    const select = document.getElementById('sheetFilter');
    if (!select) return;
    const prevValue = select.value || 'all';
    const sheets = new Set();
    let hasBlank = false;
    orders.forEach(o => {
        if (o.paperSheet == null || o.paperSheet === '') hasBlank = true;
        else sheets.add(String(o.paperSheet));
    });
    const sorted = [...sheets].sort((a, b) => Number(a) - Number(b));
    let html = '<option value="all">全部張數</option>';
    sorted.forEach(s => {
        const safe = Store.escapeHtml(s);
        html += `<option value="${safe}">第 ${safe} 張</option>`;
    });
    if (hasBlank) html += '<option value="__blank__">未填紙本張數</option>';
    select.innerHTML = html;
    const validValues = new Set(['all', ...sorted, ...(hasBlank ? ['__blank__'] : [])]);
    select.value = validValues.has(prevValue) ? prevValue : 'all';
}

function applyOrderFilters() {
    const searchEl = document.getElementById('searchInput');
    const paymentEl = document.getElementById('paymentFilter');
    const sheetEl = document.getElementById('sheetFilter');

    const term = searchEl ? searchEl.value.trim().toLowerCase() : '';
    const payment = paymentEl ? paymentEl.value : 'all';
    const sheet = sheetEl ? sheetEl.value : 'all';

    let filtered = currentOrders;

    if (orderStatusFilter !== 'all') {
        filtered = filtered.filter(o => {
            if (orderStatusFilter === 'processing') return o.status === 'processing' || o.status === 'new';
            return o.status === orderStatusFilter;
        });
    }

    if (payment === 'paid') {
        filtered = filtered.filter(o => o.paymentStatus === 'paid');
    } else if (payment === 'unpaid') {
        filtered = filtered.filter(o => o.paymentStatus !== 'paid');
    }

    if (sheet === '__blank__') {
        filtered = filtered.filter(o => o.paperSheet == null || o.paperSheet === '');
    } else if (sheet !== 'all') {
        filtered = filtered.filter(o => String(o.paperSheet) === sheet);
    }

    if (term) {
        if (term.startsWith('#')) {
            const idTerm = term.substring(1);
            if (idTerm) {
                filtered = filtered.filter(o => o.id && o.id.toString().toLowerCase() === idTerm);
            }
        } else {
            filtered = filtered.filter(o =>
                (o.id && o.id.toString().toLowerCase().includes(term)) ||
                (o.paperSheet != null && String(o.paperSheet).includes(term)) ||
                (o.name && o.name.toLowerCase().includes(term)) ||
                (o.phone && o.phone.includes(term))
            );
        }
    }

    renderOrders(filtered);
}

function searchOrders() {
    applyOrderFilters();
}

async function loadOrders() {
    const tableBody = document.getElementById('orderTableBody');
    tableBody.innerHTML = '<tr><td colspan="10" style="text-align:center;">載入中...</td></tr>';

    currentOrders = await Store.getOrders();
    const availableIds = new Set(currentOrders.map(order => String(order._docId || order.id)));
    [...selectedOrderIds].forEach(id => { if (!availableIds.has(id)) selectedOrderIds.delete(id); });
    sortOrders(); // Enforce sort stability
    updateDashboardStats(currentOrders);
    updateOrderStatusCounts(currentOrders);
    populateOrderSheetFilter(currentOrders);
    applyOrderFilters();
}

function renderOrders(orders) {
    window.lastRenderedOrders = orders;
    const tableBody = document.getElementById('orderTableBody');
    if (orders.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="10" style="text-align:center;">目前沒有訂單</td></tr>';
        updateBulkSelectionUI([]);
        return;
    }

    const statusMap = {
        'new': '<span class="status-badge status-new">新訂單</span>',
        'processing': '<span class="status-badge status-new">處理中</span>',
        'confirmed': '<span class="status-badge" style="background:#3498db; color:white;">已確認</span>',
        'completed': '<span class="status-badge status-completed">已完成</span>',
        'cancelled': '<span class="status-badge" style="background:#95a5a6; color:white;">已取消</span>'
    };

    tableBody.innerHTML = orders.map(order => {
        const docKey = String(order._docId || order.id);
        const safeDocKey = Store.escapeHtml(docKey);
        const safeId = Store.escapeHtml(order.id);
        const safeName = Store.escapeHtml(order.name);
        const safePhone = Store.escapeHtml(order.phone || '');
        const sheetText = order.paperSheet != null && order.paperSheet !== '' ? Store.escapeHtml(order.paperSheet) : '—';
        const isSelected = selectedOrderIds.has(docKey);
        return `
        <tr data-doc-key="${safeDocKey}" class="${isSelected ? 'order-row-selected' : ''}" onclick="handleOrderRowClick('${safeDocKey}')" style="cursor:pointer;">
            <td class="order-selection-cell" style="display:${orderSelectionMode ? 'table-cell' : 'none'};"><input type="checkbox" aria-label="選取訂單 ${safeId}" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation()" onchange="toggleOrderSelection('${safeDocKey}', this.checked)"></td>
            <td><span class="mobile-label">訂單編號</span>#${safeId}</td>
            <td><span class="mobile-label">紙本張數</span>${sheetText}</td>
            <td><span class="mobile-label">訂購人</span>${safeName}</td>
            <td><span class="mobile-label">電話</span>${safePhone}</td>
            <td><span class="mobile-label">付款狀態</span>${order.paymentStatus === 'paid' ? '<span style="color:green">已付款</span>' : '<span style="color:red">未付款</span>'}</td>
            <td><span class="mobile-label">總金額</span>${Store.formatCurrency(order.totalAmount)}</td>
            <td><span class="mobile-label">訂單狀態</span>${statusMap[order.status] || Store.escapeHtml(order.status)}</td>
            <td><span class="mobile-label">訂購時間</span>${Store.formatDate(order.createdAt)}</td>
            <td>
                <span class="mobile-label">操作</span>
                <button class="btn btn-outline" style="padding:4px 8px; font-size:0.8rem;" onclick="event.stopPropagation(); openOrderModal('${safeDocKey}')">查看</button>
            </td>
        </tr>
    `;
    }).join('');
    updateBulkSelectionUI(orders);
}

function handleOrderRowClick(orderDocId) {
    if (orderSelectionMode) {
        const key = String(orderDocId);
        const shouldSelect = !selectedOrderIds.has(key);
        toggleOrderSelection(key, shouldSelect);
        syncOrderRowCheckboxUI(key, shouldSelect);
        return;
    }
    openOrderModal(orderDocId);
}

function syncOrderRowCheckboxUI(orderDocId, checked) {
    const key = String(orderDocId);
    const rows = document.querySelectorAll('#orderTableBody tr');
    rows.forEach(row => {
        if (row.getAttribute('data-doc-key') === key) {
            row.classList.toggle('order-row-selected', checked);
            const cb = row.querySelector('input[type="checkbox"]');
            if (cb) cb.checked = checked;
        }
    });
}

function updateBulkSelectionUI(visibleOrders = []) {
    const isOrdersTab = document.getElementById('nav-orders')?.classList.contains('active');
    document.body.classList.toggle('selection-mode-active', Boolean(isOrdersTab && orderSelectionMode));

    const count = document.getElementById('selectedOrderCount');
    if (count) count.innerText = selectedOrderIds.size;

    const totalEl = document.getElementById('selectedOrderTotal');
    if (totalEl) {
        const selectedSum = currentOrders
            .filter(o => selectedOrderIds.has(String(o._docId || o.id)))
            .reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);
        totalEl.innerText = Store.formatCurrency(selectedSum);
    }

    const helperBar = document.getElementById('selectionHelperBar');
    if (helperBar) helperBar.classList.toggle('active', orderSelectionMode);

    const toolbar = document.getElementById('bulkActionsToolbar');
    if (toolbar) toolbar.classList.toggle('visible', Boolean(isOrdersTab && orderSelectionMode && selectedOrderIds.size > 0));

    const selectionHeader = document.getElementById('selectionHeaderCell');
    if (selectionHeader) selectionHeader.style.display = orderSelectionMode ? 'table-cell' : 'none';

    const toggleButton = document.getElementById('toggleSelectionModeBtn');
    if (toggleButton) {
        toggleButton.innerText = orderSelectionMode ? '完成' : '☑️ 選取';
        toggleButton.className = orderSelectionMode ? 'btn btn-primary' : 'btn btn-outline';
    }

    const selectedVisible = visibleOrders.filter(order => selectedOrderIds.has(String(order._docId || order.id))).length;
    const allVisibleSelected = visibleOrders.length > 0 && selectedVisible === visibleOrders.length;

    const master = document.getElementById('selectVisibleOrders');
    if (master) {
        master.checked = allVisibleSelected;
        master.indeterminate = selectedVisible > 0 && selectedVisible < visibleOrders.length;
    }

    const btnAll = document.getElementById('btnSelectAllVisible');
    if (btnAll) {
        btnAll.innerText = allVisibleSelected ? '取消全選' : `全選目前 (${visibleOrders.length})`;
        btnAll.disabled = visibleOrders.length === 0;
    }

    const btnClear = document.getElementById('btnClearSelection');
    if (btnClear) btnClear.disabled = selectedOrderIds.size === 0;
}

function toggleOrderSelectionMode() {
    if (orderSelectionMode) {
        exitOrderSelectionMode();
        return;
    }
    orderSelectionMode = true;
    renderOrders(window.lastRenderedOrders || currentOrders);
}

function exitOrderSelectionMode() {
    orderSelectionMode = false;
    selectedOrderIds.clear();
    renderOrders(window.lastRenderedOrders || currentOrders);
}

function toggleOrderSelection(orderDocId, checked) {
    const key = String(orderDocId);
    if (checked) selectedOrderIds.add(key);
    else selectedOrderIds.delete(key);
    syncOrderRowCheckboxUI(key, checked);
    updateBulkSelectionUI(window.lastRenderedOrders || currentOrders);
}

function toggleVisibleOrders(checked) {
    const visibleIds = new Set((window.lastRenderedOrders || []).map(order => String(order._docId || order.id)));
    visibleIds.forEach(id => checked ? selectedOrderIds.add(id) : selectedOrderIds.delete(id));
    renderOrders(window.lastRenderedOrders || currentOrders);
}

function toggleAllVisibleButton() {
    const visibleOrders = window.lastRenderedOrders || [];
    const selectedVisible = visibleOrders.filter(order => selectedOrderIds.has(String(order._docId || order.id))).length;
    const shouldCheck = !(visibleOrders.length > 0 && selectedVisible === visibleOrders.length);
    toggleVisibleOrders(shouldCheck);
}

function selectOrdersByPredicate(kind) {
    const visibleOrders = window.lastRenderedOrders || [];
    let matched = 0;
    selectedOrderIds.clear();
    visibleOrders.forEach(order => {
        const hit = kind === 'unpaid'
            ? order.paymentStatus !== 'paid' && order.status !== 'cancelled'
            : kind === 'processing'
                ? order.status === 'processing' || order.status === 'new'
                : false;
        if (hit) {
            selectedOrderIds.add(String(order._docId || order.id));
            matched++;
        }
    });
    renderOrders(visibleOrders);
    if (matched === 0) {
        alert(kind === 'unpaid' ? '目前顯示的訂單中沒有未付款項目。' : '目前顯示的訂單中沒有處理中項目。');
    }
}

function clearOrderSelection() {
    selectedOrderIds.clear();
    renderOrders(window.lastRenderedOrders || currentOrders);
}

async function applyBulkOrderAction(passedAction = null) {
    const selectEl = document.getElementById('bulkActionSelect');
    const action = passedAction || (selectEl ? selectEl.value : '');
    const ids = [...selectedOrderIds];
    if (!action) return alert('請先選擇批次操作');
    if (!ids.length) return alert('請先勾選訂單');

    const actionLabels = {
        'status:processing': '改為處理中',
        'status:confirmed': '改為已確認',
        'status:completed': '改為已完成（並標記為已付款）',
        'status:cancelled': '改為已取消',
        'payment:paid': '標記為已付款',
        'payment:unpaid': '標記為未付款',
        'delete': '刪除'
    };
    const deleting = action === 'delete';
    const promptText = deleting
        ? `確定要永久刪除選取的 ${ids.length} 筆訂單嗎？此動作無法復原。`
        : `確定要將 ${ids.length} 筆訂單${actionLabels[action]}嗎？`;
    if (!confirm(promptText)) return;

    const actionBtns = document.querySelectorAll('#bulkActionsToolbar .bulk-act-btn');
    actionBtns.forEach(b => b.disabled = true);

    try {
        const { doc, deleteDoc } = window.firebase;
        await Promise.all(ids.map(docId => {
            if (deleting) return deleteDoc(doc(Store.db, 'orders', docId));
            const [type, value] = action.split(':');
            if (type === 'status') {
                const payload = value === 'completed' ? { status: value, paymentStatus: 'paid' } : { status: value };
                return Store.updateOrder(docId, payload);
            }
            return Store.updateOrder(docId, { paymentStatus: value });
        }));
        selectedOrderIds.clear();
        orderSelectionMode = false;
        if (deleting && Store.syncOrderCounter) await Store.syncOrderCounter();
        if (selectEl) selectEl.value = '';
        await loadOrders();
        alert(`已完成 ${ids.length} 筆訂單的批次操作`);
    } catch (error) {
        console.error('Bulk order action failed:', error);
        await loadOrders();
        alert('批次操作未能全部完成，請重新整理訂單後確認結果。');
    } finally {
        actionBtns.forEach(b => b.disabled = false);
    }
}

function updateDashboardStats(orders) {
    document.getElementById('statsTotal').innerText = orders.length;
    document.getElementById('statsNew').innerText = orders.filter(o => o.status === 'processing' || o.status === 'new').length;

    // Revenue (exclude cancelled)
    const revenue = orders
        .filter(o => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.totalAmount, 0);

    document.getElementById('statsRevenue').innerText = Store.formatCurrency(revenue);
}


// Search & Sort implementation
var currentSort = { key: 'id', dir: 'desc' }; // Default sort by ID desc

function toggleSort(key) {
    if (currentSort.key === key) {
        currentSort.dir = currentSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
        currentSort.key = key;
        currentSort.dir = 'asc'; // New key starts asc
    }

    // Update Icons
    ['id', 'status', 'time'].forEach(k => {
        const icon = document.getElementById(`sort-${k}-icon`);
        if (icon) {
            icon.innerText = '▼';
            icon.style.color = '#ccc';
        }
    });

    const activeIcon = document.getElementById(`sort-${key}-icon`);
    if (activeIcon) {
        activeIcon.innerText = currentSort.dir === 'asc' ? '▲' : '▼';
        activeIcon.style.color = '#333';
    }

    sortOrders();
    searchOrders();
}

function sortOrders() {
    currentOrders.sort((a, b) => {
        let valA, valB;

        if (currentSort.key === 'id') {
            // Extract number from A1, A2...
            valA = parseInt(a.id.replace(/\D/g, '')) || 0;
            valB = parseInt(b.id.replace(/\D/g, '')) || 0;
        } else if (currentSort.key === 'status') {
            // Sort by status logic: new > processing > confirmed > completed > cancelled
            const statusWeight = { 'new': 1, 'processing': 2, 'confirmed': 3, 'completed': 4, 'cancelled': 5 };
            valA = statusWeight[a.status] || 99;
            valB = statusWeight[b.status] || 99;
        } else if (currentSort.key === 'time') {
            valA = new Date(a.createdAt).getTime();
            valB = new Date(b.createdAt).getTime();
        }

        if (valA < valB) return currentSort.dir === 'asc' ? -1 : 1;
        if (valA > valB) return currentSort.dir === 'asc' ? 1 : -1;
        return 0;
    });
}


// === Menu Management ===

async function loadMenuAdmin() {
    const tableBody = document.getElementById('menuTableBody');
    tableBody.innerHTML = '<tr><td colspan="7" style="text-align:center;">載入中...</td></tr>';
    await Store.getProducts(); // Ensure data is loaded
    renderMenuAdmin();
}

function renderMenuAdmin() {
    const products = Store.products; // Already sorted by ID in Store.js
    const tableBody = document.getElementById('menuTableBody');

    if (!products || products.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="7" style="text-align:center;">目前沒有菜色</td></tr>';
        return;
    }

    tableBody.innerHTML = products.map((p, index) => {
        const safeDocId = Store.escapeHtml(p._id);
        const safeName = Store.escapeHtml(p.name);
        const safeDesc = Store.escapeHtml(p.desc || '');
        return `
        <tr>
            <td style="font-weight:bold;">${p.id}</td>
            <td style="font-weight:bold;">${safeName}</td>
            <td>${p.price}</td>
            <td>
                <button class="btn btn-sm ${p.isSoldOut ? 'btn-red' : 'btn-green'}" 
                    style="padding:2px 8px; font-size:0.8rem; background:${p.isSoldOut ? '#e74c3c' : '#2ecc71'}; color:white; border:none;"
                    onclick="toggleProductStatus('${safeDocId}', ${p.isSoldOut === true})">
                    ${p.isSoldOut ? '已售完' : '上架中'}
                </button>
            </td>
            <td style="color:#666; max-width:300px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                ${safeDesc}
            </td>
            <td>
                <button class="btn btn-outline" style="padding:2px 8px;" 
                    onclick="moveProduct(${index}, -1)" ${index === 0 ? 'disabled' : ''}>上移</button>
                <button class="btn btn-outline" style="padding:2px 8px;" 
                    onclick="moveProduct(${index}, 1)" ${index === products.length - 1 ? 'disabled' : ''}>下移</button>
            </td>
            <td>
                <button class="btn btn-outline" onclick="editProduct('${safeDocId}', ${p.id})">編輯</button>
                <button class="btn btn-outline" style="color:red; border-color:red;" onclick="deleteProductById('${safeDocId}')">刪除</button>
            </td>
        </tr>
    `;
    }).join('');
}

async function moveProduct(index, direction) {
    const products = [...Store.products]; // Clone
    const targetIndex = index + direction;

    if (targetIndex < 0 || targetIndex >= products.length) return;

    // 1. Move Item in Array
    const [movedItem] = products.splice(index, 1);
    products.splice(targetIndex, 0, movedItem);

    // 2. Renumber All
    await renumberAllProducts(products);
}

async function renumberAllProducts(msgProducts) {
    try {
        const { updateDoc, doc } = window.firebase;
        const updates = [];

        // Disable UI during batch update
        const btns = document.querySelectorAll('.btn'); // Target only buttons
        btns.forEach(b => b.disabled = true);

        for (let i = 0; i < msgProducts.length; i++) {
            const p = msgProducts[i];
            const newId = i + 1; // Enforce 1-based sequential ID

            if (p.id !== newId) {
                const ref = doc(Store.db, "products", p._id);
                updates.push(updateDoc(ref, { id: newId }));
            }
        }

        if (updates.length > 0) {
            await Promise.all(updates);
            console.log(`Renumbered ${updates.length} products.`);
        }

        await Store.loadProducts();
        renderMenuAdmin();

    } catch (e) {
        console.error("Renumber Error:", e);
        alert("重新編號失敗，請重試");
        await Store.loadProducts();
        renderMenuAdmin();
    } finally {
        const btns = document.querySelectorAll('.btn');
        btns.forEach(b => b.disabled = false);
    }
}

// Toggle Sold Out Status
async function toggleProductStatus(docId, currentStatus) {
    try {
        await Store.updateProduct(docId, { isSoldOut: !currentStatus });
        // Refresh handled by real-time listener or manual reload
        // Since we don't have real-time listener for products yet, manually reload
        loadMenuAdmin();
    } catch (e) {
        console.error("Toggle Status Error:", e);
        alert("狀態更新失敗");
    }
}

// === Batch Import Logic ===
function openBatchModal() {
    document.getElementById('batchModal').style.display = 'flex';
}

function closeBatchModal() {
    document.getElementById('batchModal').style.display = 'none';
    document.getElementById('batchInput').value = '';
}

async function saveBatch() {
    const input = document.getElementById('batchInput').value.trim();
    if (!input) return;

    const lines = input.split('\n');
    let successCount = 0;

    if (!confirm(`確定要匯入 ${lines.length} 筆資料嗎？`)) return;

    // Show loading state
    const btn = document.querySelector('#batchModal .btn-primary');
    const originalText = btn.innerText;
    btn.innerText = '匯入中...';
    btn.disabled = true;

    try {
        for (const line of lines) {
            // Expected format: Name, Price, Desc
            // Allow comma or tab separation
            const parts = line.split(/[,，\t]/);
            if (parts.length >= 2) {
                const name = parts[0].trim();
                const price = Number(parts[1].trim().replace(/[^0-9]/g, ''));
                const desc = parts[2] ? parts[2].trim() : '';

                if (name && price) {
                    await Store.addProduct({ name, price, desc });
                    successCount++;
                }
            }
        }
        alert(`成功匯入 ${successCount} 筆資料。`);
        closeBatchModal();
        loadMenuAdmin();
    } catch (e) {
        console.error(e);
        alert('匯入過程發生錯誤');
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
}

function openProductModal(isEdit = false) {
    document.getElementById('productModal').style.display = 'flex';
    document.getElementById('productModalTitle').innerText = isEdit ? '編輯菜色' : '新增菜色';

    if (!isEdit) {
        document.getElementById('pId').value = '';
        document.getElementById('pName').value = '';
        document.getElementById('pPrice').value = '';
        document.getElementById('pDesc').value = '';
    }
}

function closeProductModal() {
    document.getElementById('productModal').style.display = 'none';
}

function editProduct(docId, id) {
    openProductModal(true);
    // Find product
    // Note: Store.products should be populated
    const product = Store.products.find(p => p._id === docId);
    if (product) {
        document.getElementById('pId').value = docId; // Use docId for identifier
        document.getElementById('pName').value = product.name;
        document.getElementById('pPrice').value = product.price;
        document.getElementById('pDesc').value = product.desc;
    }
}

async function saveProduct(e) {
    e.preventDefault();
    const docId = document.getElementById('pId').value;
    const data = {
        name: document.getElementById('pName').value.trim(),
        price: Number(document.getElementById('pPrice').value),
        desc: document.getElementById('pDesc').value.trim()
    };

    try {
        if (docId) {
            await Store.updateProduct(docId, data);
        } else {
            await Store.addProduct(data);
        }
        closeProductModal();
        loadMenuAdmin(); // Refresh
    } catch (err) {
        console.error('Save Product Error:', err);
        alert('儲存菜色失敗：' + (err.message || '請稍後再試'));
    }
}

async function deleteProductById(docId) {
    const product = (Store.products || []).find(p => p._id === docId);
    const name = product ? product.name : '此菜色';
    await deleteProduct(docId, name);
}

async function deleteProduct(docId, name) {
    if (confirm(`確定要刪除 ${name} 嗎？`)) {
        try {
            await Store.deleteProduct(docId);
            loadMenuAdmin();
        } catch (err) {
            console.error('Delete Product Error:', err);
            alert('刪除菜色失敗：' + (err.message || '請稍後再試'));
        }
    }
}

// === Order Modal Logic ===
var curModalOrderId = null;
var currentOrderData = null;

function openOrderModal(orderKey) {
    const order = currentOrders.find(o => (o._docId || o.id) == orderKey || o.id == orderKey);
    if (!order) return;

    curModalOrderId = order._docId || order.id;
    currentOrderData = order;

    const modal = document.getElementById('orderModal');
    document.getElementById('modalId').innerText = '#' + order.id;
    document.getElementById('modalName').innerText = order.name;
    const paperSheetEl = document.getElementById('modalPaperSheet');
    if (paperSheetEl) paperSheetEl.innerText = order.paperSheet != null && order.paperSheet !== '' ? order.paperSheet : '未填寫';
    document.getElementById('modalPhone').innerText = order.phone || '';

    // Calculate and set total count
    const totalQty = (order.items || []).reduce((sum, item) => sum + item.quantity, 0);
    const countEl = document.getElementById('modalCount');
    if (countEl) countEl.innerText = totalQty + " 件";

    // Set Payment Status
    const payStatusEl = document.getElementById('modalPayStatus');
    if (payStatusEl) {
        if (order.paymentStatus === 'paid') {
            payStatusEl.innerHTML = '<span style="color:green">已付款</span>';
        } else {
            payStatusEl.innerHTML = '<span style="color:red">未付款</span>';
        }
    }

    // Set Note
    const noteEl = document.getElementById('modalNote');
    if (noteEl) noteEl.innerText = order.note || "無";

    // Helper to resolve current Live ID
    const getRealId = (item) => {
        // Try match by Name (most reliable for legacy orders)
        if (Store.products) {
            const found = Store.products.find(p => p.name === item.name);
            if (found) return found.id;
        }
        return item.id || 999;
    };

    // Sort items by CURRENT Menu ID
    const sortedItems = [...(order.items || [])].sort((a, b) => {
        return (getRealId(a) || 0) - (getRealId(b) || 0);
    });

    const itemsHtml = sortedItems.map((i, index) => `
        <div style="display:flex; justify-content:space-between; margin-bottom:5px; border-bottom:1px dashed #eee; padding-bottom:5px;">
            <span style="font-weight:bold;">${index + 1}.</span>
            <span style="flex:1; margin-left:5px;">${Store.escapeHtml(i.name)} x ${i.quantity}</span>
            <span>$${i.price * i.quantity}</span>
        </div>
    `).join('');

    document.getElementById('modalItems').innerHTML = itemsHtml;
    document.getElementById('modalTotal').innerText = Store.formatCurrency(order.totalAmount);

    // Reset Actions to Default View Mode
    const actions = document.querySelector('.modal-actions-container');
    if (actions) {
        actions.innerHTML = `
            <div class="action-group-status" style="margin-bottom: 15px;">
                <button class="btn" style="background:#f39c12; color:white; border:none; padding:8px 15px;" onclick="updateStatus('processing')">⏳ 處理中</button>
                <button class="btn" style="background:#3498db; color:white; border:none; padding:8px 15px;" onclick="updateStatus('confirmed')">🆗 已確認</button>
                <button class="btn" style="background:#27ae60; color:white; border:none; padding:8px 15px;" onclick="updateStatus('completed')">✅ 已完成</button>
            </div>

            <div class="action-group-manage">
                <button class="btn btn-outline" style="border-color:#27ae60; color:#27ae60;" onclick="togglePaymentStatus()">💰 切換付款</button>
                <button class="btn btn-outline" style="border-color:#3498db; color:#3498db;" onclick="editCurrentOrder()">✏️ 修改</button>
                <button class="btn btn-outline" style="border-color:#e74c3c; color:#e74c3c;" onclick="deleteCurrentOrder()">🗑️ 刪除</button>
                <button class="btn btn-outline" style="border-color:#ccc; color:#666;" onclick="closeModal()">關閉</button>
            </div>
        `;
    }

    modal.style.display = 'flex';
}

function closeModal() {
    document.getElementById('orderModal').style.display = 'none';
    curModalOrderId = null;
    currentOrderData = null;
}

async function togglePaymentStatus() {
    if (!curModalOrderId || !currentOrderData) return;

    const newStatus = currentOrderData.paymentStatus === 'paid' ? 'unpaid' : 'paid';
    const { doc, updateDoc } = window.firebase;

    try {
        const ref = doc(Store.db, "orders", curModalOrderId);
        await updateDoc(ref, { paymentStatus: newStatus });

        // Update local data
        currentOrderData.paymentStatus = newStatus;

        // Update UI immediately
        const payStatusEl = document.getElementById('modalPayStatus');
        if (payStatusEl) {
            if (newStatus === 'paid') {
                payStatusEl.innerHTML = '<span style="color:green">已付款</span>';
            } else {
                payStatusEl.innerHTML = '<span style="color:red">未付款</span>';
            }
        }

        // Update background list
        loadOrders();

        // alert(`已切換為：${newStatus === 'paid' ? '已付款' : '未付款'}`);
    } catch (e) {
        console.error(e);
        alert('切換付款狀態失敗');
    }
}

async function updateStatus(newStatus) {
    if (!curModalOrderId) return;

    // No confirm needed for status updates to be faster
    const { doc, updateDoc } = window.firebase;

    // Check if auto-payment should trigger
    const updateData = { status: newStatus };
    if (newStatus === 'completed') {
        updateData.paymentStatus = 'paid';
    }

    try {
        const ref = doc(Store.db, "orders", curModalOrderId);
        await updateDoc(ref, updateData);

        // Update local data
        if (currentOrderData) {
            currentOrderData.status = newStatus;

            // Auto Update Payment badge locally
            if (newStatus === 'completed') {
                currentOrderData.paymentStatus = 'paid';
                const payStatusEl = document.getElementById('modalPayStatus');
                if (payStatusEl) {
                    payStatusEl.innerHTML = '<span style="color:green">已付款</span>';
                }
            }
        }

        // closeModal(); // Removed per user request
        loadOrders();

        // alert('狀態已更新');
    } catch (e) {
        console.error(e);
        alert('更新失敗');
    }
}

async function deleteCurrentOrder() {
    if (!curModalOrderId) return;

    if (confirm('確定要刪除此訂單嗎？此動作無法復原！')) {
        const { doc, deleteDoc } = window.firebase;

        try {
            const ref = doc(Store.db, "orders", curModalOrderId);
            await deleteDoc(ref);

            // Sync counter to ensure gaps are filled or next ID is correct (if last one deleted)
            if (Store.syncOrderCounter) await Store.syncOrderCounter();

            // Also update local list immediately or just reload
            alert('訂單已刪除');
            closeModal();
            loadOrders();
        } catch (e) {
            console.error("Delete Order Error: ", e);
            alert('刪除失敗');
        }
    }
}

// Kitchen Stats
function getKitchenStats(products, orders) {
    const activeOrders = orders.filter(o => ['new', 'processing', 'confirmed'].includes(o.status));
    const total = {};
    const sheets = new Map();

    activeOrders.forEach(order => {
        const sheetKey = order.paperSheet == null || order.paperSheet === ''
            ? '未填紙本張數'
            : String(order.paperSheet);
        if (!sheets.has(sheetKey)) sheets.set(sheetKey, {});
        const sheetItems = sheets.get(sheetKey);
        (order.items || []).forEach(item => {
            const qty = Number(item.quantity) || 0;
            total[item.name] = (total[item.name] || 0) + qty;
            sheetItems[item.name] = (sheetItems[item.name] || 0) + qty;
        });
    });

    const orderedSheets = [...sheets.entries()].sort(([a], [b]) => {
        if (a === '未填紙本張數') return 1;
        if (b === '未填紙本張數') return -1;
        return Number(a) - Number(b);
    });
    return { total, sheets: orderedSheets };
}

function kitchenTableRows(products, itemMap, qtyClass = '') {
    const matchedNames = new Set();
    const qtyStyle = qtyClass ? `class="${qtyClass}"` : 'style="font-weight:bold; font-size:1.2rem;"';
    const menuRows = products.map((product, index) => {
        matchedNames.add(product.name);
        const qty = itemMap[product.name] || 0;
        if (!qty) return '';
        return `<tr><td>${index + 1}. ${Store.escapeHtml(product.name)}</td><td ${qtyStyle}>${qty}</td></tr>`;
    });
    const extraRows = Object.entries(itemMap)
        .filter(([name, qty]) => !matchedNames.has(name) && qty > 0)
        .map(([name, qty]) => `<tr><td>${Store.escapeHtml(name)} <span style="color:#888; font-size:0.85em;">（已下架／已改名）</span></td><td ${qtyStyle}>${qty}</td></tr>`);
    return menuRows.concat(extraRows).join('');
}

let kitchenSheetTabs = [];
let activeKitchenSheetTab = 0;

function renderKitchenSheetTabs() {
    const container = document.getElementById('kitchenSheetStats');
    if (!container) return;

    const totalTab = kitchenSheetTabs[0];
    const sheetTabs = kitchenSheetTabs.slice(1);
    const hasSheets = sheetTabs.length > 0;
    const isTotalActive = activeKitchenSheetTab === 0;
    const selected = kitchenSheetTabs[activeKitchenSheetTab] || totalTab;
    const itemMap = selected ? selected.itemMap : {};
    const entries = Object.values(itemMap).filter(qty => qty > 0);
    const dishCount = entries.length;
    const qtySum = entries.reduce((sum, qty) => sum + qty, 0);
    const rows = selected ? kitchenTableRows(selected.products, selected.itemMap) : '';

    const optionsHtml = sheetTabs.map((tab, i) => {
        const tabIdx = i + 1;
        return `<option value="${tabIdx}" ${tabIdx === activeKitchenSheetTab ? 'selected' : ''}>${Store.escapeHtml(tab.label)}</option>`;
    }).join('');

    const pagerHtml = hasSheets ? `
        <span class="kitchen-nav-divider"></span>
        <div class="kitchen-sheet-pager">
            <button type="button" class="btn btn-outline" style="padding:7px 12px;" onclick="stepKitchenSheetTab(-1)" ${activeKitchenSheetTab <= 1 ? 'disabled' : ''}>← 上一張</button>
            <select class="form-input kitchen-sheet-select" aria-label="選擇紙本張數" onchange="selectKitchenSheetTab(Number(this.value))">
                <option value="0" ${isTotalActive ? 'selected' : ''}>選擇單張...</option>
                ${optionsHtml}
            </select>
            <button type="button" class="btn btn-outline" style="padding:7px 12px;" onclick="stepKitchenSheetTab(1)" ${activeKitchenSheetTab >= kitchenSheetTabs.length - 1 ? 'disabled' : ''}>下一張 →</button>
        </div>
    ` : '';

    container.innerHTML = `
        <div class="kitchen-nav" role="navigation" aria-label="廚房統計切換">
            <button type="button" class="btn ${isTotalActive ? 'btn-primary' : 'btn-outline'}" onclick="selectKitchenSheetTab(0)">📊 總計</button>
            ${pagerHtml}
            <span class="kitchen-summary-meta">共 ${dishCount} 道品項、${qtySum} 份</span>
        </div>
        <div style="padding: 18px 20px 10px;">
            <h4 style="margin:0 0 12px; color:#334155;">${selected ? Store.escapeHtml(selected.label) : ''} 備料統計</h4>
            <table><thead><tr><th>菜色名稱</th><th>數量</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="2" style="text-align:center; color:#64748b;">目前沒有統計資料</td></tr>'}</tbody></table>
        </div>`;
}

function selectKitchenSheetTab(index) {
    if (!Number.isInteger(index)) return;
    activeKitchenSheetTab = Math.max(0, Math.min(index, kitchenSheetTabs.length - 1));
    renderKitchenSheetTabs();
}

function stepKitchenSheetTab(delta) {
    if (kitchenSheetTabs.length <= 1) return;
    if (activeKitchenSheetTab === 0) {
        selectKitchenSheetTab(delta > 0 ? 1 : kitchenSheetTabs.length - 1);
        return;
    }
    selectKitchenSheetTab(activeKitchenSheetTab + delta);
}

async function loadStats() {
    const [products, orders] = await Promise.all([
        Store.getProducts(),
        Store.getOrders(Store.currentYear)
    ]);
    currentOrders = orders;
    const oldKitchenTable = document.getElementById('kitchenTableBody')?.closest('table');
    if (oldKitchenTable) oldKitchenTable.style.display = 'none';
    const { total, sheets } = getKitchenStats(products, currentOrders);
    kitchenSheetTabs = [
        { label: '總計', itemMap: total, products },
        ...sheets.map(([sheet, itemMap]) => ({
            label: sheet === '未填紙本張數' ? sheet : `第 ${sheet} 張`,
            itemMap,
            products
        }))
    ];
    activeKitchenSheetTab = Math.min(activeKitchenSheetTab, Math.max(0, kitchenSheetTabs.length - 1));
    renderKitchenSheetTabs();
}

async function printStats() {
    const [products, orders] = await Promise.all([
        Store.getProducts(),
        Store.getOrders(Store.currentYear)
    ]);
    currentOrders = orders;
    const { total, sheets } = getKitchenStats(products, currentOrders);
    const hasData = Object.values(total).some(qty => qty > 0);

    if (!hasData) {
        alert('目前沒有統計資料可列印');
        return;
    }

    const dateStr = new Date().toLocaleString('zh-TW', { hour12: false });

    // 2. Open Print Window
    const win = window.open('', 'print_window', 'width=800,height=1000');
    if (!win) {
        alert('請允許開啟彈出視窗以進行列印');
        return;
    }

    const totalSection = `<section><h3>${Store.currentYear} 年 全部紙本－總備料數</h3><table><thead><tr><th>菜色名稱</th><th class="qty">數量</th></tr></thead><tbody>${kitchenTableRows(products, total, 'qty')}</tbody></table></section>`;
    const sheetSections = sheets.map(([sheet, itemMap]) => {
        const title = sheet === '未填紙本張數' ? sheet : `第 ${sheet} 張`;
        return `<section><h3>${Store.escapeHtml(title)} 備料統計</h3><table><thead><tr><th>菜色名稱</th><th class="qty">數量</th></tr></thead><tbody>${kitchenTableRows(products, itemMap, 'qty') || '<tr><td colspan="2">無菜色</td></tr>'}</tbody></table></section>`;
    }).join('');

    // 3. Write Clean HTML
    win.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>廚房備料單</title>
            <style>
                body { font-family: "Microsoft JhengHei", "Noto Sans TC", sans-serif; padding: 20px; }
                h2 { text-align: center; margin-bottom: 5px; font-size: 22px; }
                h3 { margin: 22px 0 8px; }
                .meta { text-align: center; color: #666; font-size: 14px; margin-bottom: 15px; }
                table { width: 100%; border-collapse: collapse; border: 2px solid #000; }
                th, td { border: 1px solid #999; padding: 8px 10px; text-align: left; font-size: 16px; }
                th { background-color: #f0f0f0; border-bottom: 2px solid #000; }
                .qty { font-size: 20px; font-weight: bold; text-align: center; width: 15%; }
                @media print {
                    @page { margin: 0.8cm; }
                    .no-print { display: none; }
                }
            </style>
        </head>
        <body>
            <h2>📋 廚房備料單</h2>
            <div class="meta">列印時間：${dateStr}</div>
            
            ${totalSection}
            ${sheetSections}

            <script>
                // Auto print and close
                window.onload = function() {
                    window.print();
                    // Optional: window.close() after a delay or let user close
                }
            </script>
        </body>
        </html>
    `);

    win.document.close(); // Ensure load triggers
}

// === System Functions ===

async function loadSystemSettings() {
    const btn = document.getElementById('btnToggleOrdering');
    const txt = document.getElementById('orderingStatusText');
    const deadlineInput = document.getElementById('deadlineTextInput');
    const deadlineYearLabel = document.getElementById('deadlineYearLabel');
    const orderingYearSelect = document.getElementById('orderingYearSelect');
    const orderingYearBadge = document.getElementById('orderingYearBadge');

    btn.innerText = '讀取中...';
    btn.className = 'btn btn-outline';
    btn.disabled = true;

    try {
        const years = await Store.getAvailableYears();
        if (orderingYearSelect) {
            orderingYearSelect.innerHTML = years.map(y => `<option value="${y}">${y} 年</option>`).join('');
            orderingYearSelect.value = String(Store.orderingYear);
        }
        if (orderingYearBadge) {
            orderingYearBadge.innerText = `目前訂購頁面固定顯示：${Store.orderingYear} 年`;
        }
        if (deadlineYearLabel) {
            deadlineYearLabel.innerText = `${Store.currentYear} 年 `;
        }

        const yearSettings = await Store.getYearSettings(Store.currentYear);
        if (deadlineInput) deadlineInput.value = yearSettings.deadlineText;
        const settings = await Store.getSystemSettings();
        const isOpen = settings.isOrderingOpen;

        btn.disabled = false;
        if (isOpen) {
            btn.innerText = '✅ 目前：開放訂購中 (點擊關閉)';
            btn.className = 'btn';
            btn.style.background = '#2ecc71'; // Green
            btn.style.color = 'white';
            txt.innerText = '目前狀態：店家正常接單中';
            txt.style.color = '#27ae60';
        } else {
            btn.innerText = '⛔ 目前：已停止訂購 (點擊開啟)';
            btn.className = 'btn';
            btn.style.background = '#e74c3c'; // Red
            btn.style.color = 'white';
            txt.innerText = '目前狀態：已暫停，顧客無法下單';
            txt.style.color = '#c0392b';
        }
        // Store for toggle
        btn.dataset.status = isOpen;
    } catch (e) {
        console.error(e);
        btn.innerText = '讀取失敗';
    }
}

async function saveOrderingYear() {
    const select = document.getElementById('orderingYearSelect');
    const year = Number(select && select.value);
    if (!Number.isInteger(year)) {
        alert('請選擇有效的年份');
        return;
    }
    if (!confirm(`確定要將前台訂購頁面固定為 ${year} 年嗎？\n\n儲存後，訂購頁面會顯示 ${year} 年的菜單與截止日，新訂單也會記入 ${year} 年。`)) {
        return;
    }
    try {
        await Store.setOrderingYear(year);
        const badge = document.getElementById('orderingYearBadge');
        if (badge) badge.innerText = `目前訂購頁面固定顯示：${Store.orderingYear} 年`;
        updateHeaderOrderingYearBadge();
        alert(`已將訂購頁面固定為 ${year} 年！`);
    } catch (error) {
        console.error('Save Ordering Year Error:', error);
        alert('儲存訂購年度失敗：' + (error.message || '請檢查網路連線後重試。'));
    }
}

async function saveDeadlineText() {
    const input = document.getElementById('deadlineTextInput');
    const deadlineText = input.value.trim();
    if (!deadlineText) {
        alert('請輸入訂購截止日');
        input.focus();
        return;
    }
    try {
        await Store.updateYearSettings(Store.currentYear, { deadlineText });
        alert(`${Store.currentYear} 年訂購截止日已儲存`);
    } catch (error) {
        console.error('Save Deadline Error:', error);
        alert('儲存截止日失敗，請檢查網路連線後重試。');
    }
}

async function toggleOrderingStatus() {
    const btn = document.getElementById('btnToggleOrdering');
    const currentStatus = btn.dataset.status === 'true';
    const newStatus = !currentStatus;

    if (!confirm(newStatus ? '確定要「開啟接單」系統嗎？' : '確定要「暫停接單」嗎？')) {
        return;
    }

    try {
        console.log('Step 1: Calling updateSystemSettings with', newStatus);
        // alert('Step 1: 正在更新資料庫...'); // Debug
        await Store.updateSystemSettings({ isOrderingOpen: newStatus });

        console.log('Step 2: Update success, reloading...');
        // alert('Step 2: 資料庫更新完成'); // Debug
        await loadSystemSettings();

        console.log('Step 3: Reload done');
    } catch (e) {
        console.error("System Settings Error:", e);
        alert('更新失敗，請檢查網路連線或稍後再試。\n錯誤訊息: ' + (e.message || e));
    }
}

function csvCell(value) {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
}

async function exportToExcel() {
    const orders = await Store.getOrders();
    const products = await Store.getProducts(); // Get full product list for headers

    if (orders.length === 0) {
        alert('目前沒有訂單可匯出');
        return;
    }

    // 1. Build Headers (include any renamed/deleted items found in orders)
    let headers = ['訂單編號', '紙本張數', '訂購人', '電話', '備註'];
    const productNameSet = new Set(products.map(p => p.name));
    orders.forEach(o => (o.items || []).forEach(i => { if (i && i.name) productNameSet.add(i.name); }));
    const productNames = [...productNameSet];
    headers = headers.concat(productNames);
    headers = headers.concat(['付款狀態', '總金額', '狀態', '訂購時間']);

    let csvContent = headers.map(csvCell).join(',') + "\n";

    // 2. Build Rows
    orders.forEach(o => {
        const itemMap = {};
        if (o.items && Array.isArray(o.items)) {
            o.items.forEach(i => {
                itemMap[i.name] = (itemMap[i.name] || 0) + (Number(i.quantity) || 0);
            });
        }

        let row = [
            `#${o.id}`,
            o.paperSheet ?? '',
            o.name || '',
            `'${o.phone || ''}`, // Force string
            o.note || ''
        ];

        // Fill product columns
        productNames.forEach(pName => {
            const qty = itemMap[pName] || 0;
            row.push(qty > 0 ? qty : '');
        });

        const statusMap = {
            'processing': '處理中',
            'confirmed': '已確認',
            'completed': '已完成',
            'cancelled': '已取消',
            'new': '新訂單',
            'unpaid': '未付款'
        };
        const statusText = statusMap[o.status] || o.status;
        const payStatus = o.paymentStatus === 'paid' ? '已付款' : '未付款';

        row.push(payStatus);
        row.push(o.totalAmount);
        row.push(statusText);
        row.push(Store.formatDate(o.createdAt));

        csvContent += row.map(csvCell).join(',') + "\n";
    });

    // Add BOM for Excel Chinese support
    const blob = new Blob(["\uFEFF" + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);

    link.setAttribute("href", url);
    link.setAttribute("download", `合誼年菜_${Store.currentYear}年_訂單報表_${new Date().toISOString().slice(0, 10)}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

async function downloadBackup() {
    const [orders, products, yearsConfig] = await Promise.all([
        Store.getOrders('all'),
        Store.getAllProducts(),
        Store.getYearsConfig()
    ]);

    const data = {
        backupVersion: 2,
        scope: 'all-years',
        timestamp: new Date().toISOString(),
        yearsConfig: yearsConfig,
        products: products,
        orders: orders
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);

    link.setAttribute("href", url);
    link.setAttribute("download", `li_family_backup_all_${new Date().toISOString().slice(0, 10)}.json`);
    link.click();
    URL.revokeObjectURL(url);
}

// Restore function - Safe for both full multi-year backups and legacy single-year backups
async function restoreBackup(input) {
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = JSON.parse(e.target.result);
            const isFullBackup = data.scope === 'all-years';
            const targetYear = Number(data.year || Store.legacyYear);

            const warnMsg = isFullBackup
                ? '⚠️【嚴重警告】⚠️\n\n這份是「全年度備份」，還原會清空所有年度的現有菜色與訂單，並恢復成備份檔的狀態！\n\n此動作無法復原，確定要繼續嗎？'
                : `⚠️【注意】⚠️\n\n這份是舊版「單年度備份」，只會清空並還原 ${targetYear} 年的菜色與訂單（其他年度資料會保留）。\n\n確定要繼續嗎？`;

            if (!confirm(warnMsg)) {
                input.value = '';
                return;
            }

            const { getDocs, collection, deleteDoc, doc, setDoc, addDoc } = window.firebase;

            const clearCollection = async (path, filterFn = null) => {
                const snapshot = await getDocs(collection(Store.db, path));
                const docsToDelete = filterFn ? snapshot.docs.filter(filterFn) : snapshot.docs;
                const deletePromises = docsToDelete.map(d => deleteDoc(doc(Store.db, path, d.id)));
                await Promise.all(deletePromises);
            };

            const matchesYear = d => Number(d.data().year || Store.legacyYear) === targetYear;

            // 1. Clear Existing Data (all years only for full backups)
            console.log("Clearing products...");
            await clearCollection('products', isFullBackup ? null : matchesYear);
            console.log("Clearing orders...");
            await clearCollection('orders', isFullBackup ? null : matchesYear);

            // 2. Restore Products
            if (data.products && Array.isArray(data.products)) {
                let pCount = 0;
                for (const p of data.products) {
                    const { _id, ...pData } = p;
                    if (!isFullBackup && !pData.year) pData.year = targetYear;
                    await addDoc(collection(Store.db, "products"), pData);
                    pCount++;
                }
                console.log(`Restored ${pCount} products`);
            }

            // 3. Restore Orders
            if (data.orders && Array.isArray(data.orders)) {
                let oCount = 0;
                for (const o of data.orders) {
                    const { _docId, _id, ...oData } = o;
                    if (!isFullBackup && !oData.year) oData.year = targetYear;
                    if (oData.id) {
                        const docId = _docId || Store.getOrderDocId(oData.id, oData.year || Store.legacyYear);
                        await setDoc(doc(Store.db, "orders", docId), oData);
                    } else {
                        await addDoc(collection(Store.db, "orders"), oData);
                    }
                    oCount++;
                }
                console.log(`Restored ${oCount} orders`);
            }

            // 4. Restore Years Config (full backups only) & sync order counter
            if (isFullBackup && data.yearsConfig) {
                await setDoc(doc(Store.db, "settings", "years"), data.yearsConfig);
            }
            if (Store.syncOrderCounter) await Store.syncOrderCounter();

            alert('✅ 資料還原成功！已恢復到備份狀態。');
            location.reload();

        } catch (err) {
            console.error("Restore Error:", err);
            alert('❌ 還原失敗：' + err.message);
        } finally {
            input.value = '';
        }
    };
    reader.readAsText(file);
}
window.toggleSidebar = toggleSidebar;

// Edit Order Logic
async function editCurrentOrder() {
    if (!currentOrderData) return;

    const container = document.getElementById('modalItems');

    // 0. Toggle ID/Name/Phone to Edit Mode
    document.getElementById('modalId').innerHTML = `<input type="text" id="edit-id" value="${Store.escapeHtml(currentOrderData.id)}" style="width:140px; font-size:1.2rem; font-weight:bold; padding:5px; border:1px solid #ddd; border-radius:4px;">`;
    document.getElementById('modalName').innerHTML = `<input type="text" id="edit-name" value="${Store.escapeHtml(currentOrderData.name || '')}" style="width:100%; box-sizing:border-box; padding:5px; border:1px solid #ddd; border-radius:4px;">`;
    document.getElementById('modalPaperSheet').innerHTML = `<input type="number" id="edit-paper-sheet" min="1" step="1" value="${Store.escapeHtml(currentOrderData.paperSheet ?? '')}" style="width:100%; box-sizing:border-box; padding:5px; border:1px solid #ddd; border-radius:4px;">`;
    document.getElementById('modalPhone').innerHTML = `<input type="text" id="edit-phone" value="${Store.escapeHtml(currentOrderData.phone || '')}" style="width:100%; box-sizing:border-box; padding:5px; border:1px solid #ddd; border-radius:4px;">`;

    // 1. Render existing items
    const itemsHtml = currentOrderData.items.map((item, index) => `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; border-bottom:1px solid #eee; padding-bottom:10px;">
            <div style="flex:1;">
                <div style="font-weight:bold;">${Store.escapeHtml(item.name)}</div>
                <div style="font-size:0.9rem; color:#666;">$${item.price}</div>
            </div>
            <div style="display:flex; align-items:center; gap:5px;">
                <button type="button" onclick="adjustEditQty(${index}, -1)" style="padding:5px 10px;">-</button>
                <input type="number" id="edit-qty-${index}" value="${item.quantity}" style="width:50px; text-align:center;" min="0">
                <button type="button" onclick="adjustEditQty(${index}, 1)" style="padding:5px 10px;">+</button>
                <button type="button" onclick="removeEditItem(${index})" style="background:#e74c3c; color:white; border:none; padding:5px 10px; border-radius:4px; margin-left:5px;">刪除</button>
            </div>
        </div>
    `).join('');

    // 2. Render Add Item Section
    const products = Store.products || [];
    const options = products.map(p => `<option value="${Store.escapeHtml(p._id)}">${Store.escapeHtml(p.name)} ($${p.price})</option>`).join('');

    const addSectionHtml = products.length > 0 ? `
        <div style="margin-top:15px; padding-top:15px; border-top:2px dashed #eee;">
            <div style="display:flex; gap:10px;">
                <select id="newItemSelect" style="flex:1; padding:8px; border:1px solid #ddd; border-radius:4px;">
                    ${options}
                </select>
                <button type="button" class="btn btn-sm" style="background:#2ecc71; color:white;" onclick="addNewItemToEdit()">＋ 新增</button>
            </div>
        </div>
    ` : '';

    const noteHtml = `
        <div style="margin-top:10px; padding-top:10px; border-top:1px solid #eee;">
            <label style="font-weight:bold; display:block; margin-bottom:5px;">訂單備註</label>
            <textarea id="edit-note" style="width:100%; height:60px; padding:8px; border:1px solid #ddd; border-radius:4px; resize:none;">${Store.escapeHtml(currentOrderData.note || '')}</textarea>
        </div>
    `;

    container.innerHTML = itemsHtml + addSectionHtml + noteHtml;

    const actions = document.querySelector('.modal-actions-container');
    actions.setAttribute('data-original', actions.innerHTML);
    actions.innerHTML = `
        <div class="action-group-edit">
            <button class="btn btn-outline" onclick="cancelEditOrder()">取消</button>
            <button class="btn btn-primary" onclick="saveEditedOrder()">💾 儲存變更</button>
        </div>
    `;
}

function addNewItemToEdit() {
    // 1. Sync current values to state
    currentOrderData.items.forEach((item, index) => {
        const input = document.getElementById(`edit-qty-${index}`);
        if (input) item.quantity = parseInt(input.value) || 0;
    });

    // 2. Get new item selection
    const select = document.getElementById('newItemSelect');
    const docId = select.value;
    const product = Store.products.find(p => p._id === docId);

    if (product) {
        // Check if already exists
        const existing = currentOrderData.items.find(i => i.name === product.name);
        if (existing) {
            existing.quantity += 1;
            alert(`已增加 "${product.name}" 數量`);
        } else {
            currentOrderData.items.push({
                name: product.name,
                price: product.price,
                quantity: 1
            });
        }
        // 3. Re-render
        editCurrentOrder();
    }
}

function adjustEditQty(index, delta) {
    const input = document.getElementById(`edit-qty-${index}`);
    let val = parseInt(input.value) || 0;
    val += delta;
    if (val < 0) val = 0;
    input.value = val;
    // Update state to effectively track for re-renders or save
    if (currentOrderData.items[index]) {
        currentOrderData.items[index].quantity = val;
    }
}

function removeEditItem(index) {
    if (confirm('確定要刪除此品項嗎？')) {
        // Remove from array and re-render
        currentOrderData.items.splice(index, 1);
        editCurrentOrder();
    }
}

async function saveEditedOrder() {
    if (!currentOrderData) return;

    // Sync one last time just in case (though adjustQty handles it)
    currentOrderData.items.forEach((item, index) => {
        const input = document.getElementById(`edit-qty-${index}`);
        if (input) item.quantity = parseInt(input.value) || 0;
    });

    const newItems = currentOrderData.items.filter(i => i.quantity > 0);
    const newTotal = newItems.reduce((sum, i) => sum + (i.price * i.quantity), 0);

    const noteInput = document.getElementById('edit-note');
    const newNote = noteInput ? noteInput.value.trim() : (currentOrderData.note || '');

    // Get Name & Phone
    const nameInput = document.getElementById('edit-name');
    const newName = nameInput ? nameInput.value.trim() : currentOrderData.name;

    const phoneInput = document.getElementById('edit-phone');
    const newPhone = phoneInput ? phoneInput.value.trim() : currentOrderData.phone;

    const paperSheetInput = document.getElementById('edit-paper-sheet');
    const paperSheetValue = paperSheetInput ? paperSheetInput.value.trim() : String(currentOrderData.paperSheet ?? '');
    const newPaperSheet = paperSheetValue === '' ? null : Number(paperSheetValue);
    if (newPaperSheet !== null && (!Number.isInteger(newPaperSheet) || newPaperSheet < 1)) {
        alert("紙本張數請輸入大於 0 的整數，或留空。");
        return;
    }

    // Get New ID
    const idInput = document.getElementById('edit-id');
    const newId = idInput ? idInput.value.trim().toUpperCase() : currentOrderData.id;

    if (!newId) {
        alert("訂單編號不能為空！");
        return;
    }

    const oldDocId = currentOrderData._docId || currentOrderData.id;

    try {
        const updateData = {
            items: newItems,
            totalAmount: newTotal,
            note: newNote,
            name: newName,
            phone: newPhone,
            paperSheet: newPaperSheet
        };

        let targetDocId = oldDocId;

        if (newId !== currentOrderData.id) {
            // ID Changed: Use Change Order ID Transaction
            if (confirm(`確定要修改訂單編號嗎？\n原編號：${currentOrderData.id}\n新編號：${newId}\n(注意：這會視為建立新訂單並刪除舊訂單)`)) {
                targetDocId = await Store.changeOrderId(oldDocId, newId, { ...currentOrderData, ...updateData });

                // IMPORTANT: Update local IDs so subsequent reloads work
                currentOrderData.id = newId;
                currentOrderData._docId = targetDocId;
                curModalOrderId = targetDocId;
            } else {
                return; // Cancel save if rejected
            }
        } else {
            // ID Not Changed: Regular Update
            await Store.updateOrder(oldDocId, updateData);
        }

        alert('訂單更新成功！');

        // Reload orders first to get fresh data
        await loadOrders();

        // Refresh modal view (Exit edit mode, show updated info)
        openOrderModal(targetDocId);

    } catch (e) {
        console.error(e);
        if (e.message.includes('NEW_ID_EXISTS')) {
            alert('修改失敗：新編號已存在！請使用其他編號。');
        } else {
            alert('更新失敗：' + e.message);
        }
    }
}

function cancelEditOrder() {
    closeModal();
}
