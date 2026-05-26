const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

let db;

// Initialize database
async function initDB() {
    db = await open({
        filename: './business.db',
        driver: sqlite3.Database
    });

    // Create tables - FIXED: removed incorrect slashes
    await db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            fullname TEXT NOT NULL,
            role TEXT DEFAULT 'admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS stock (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_name TEXT NOT NULL,
            quantity INTEGER DEFAULT 0,
            buy_price REAL DEFAULT 0,
            sell_price REAL DEFAULT 0,
            category TEXT,
            sku TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS sales (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_number TEXT UNIQUE NOT NULL,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            unit_price REAL NOT NULL,
            total_amount REAL NOT NULL,
            profit REAL NOT NULL,
            customer_name TEXT,
            sale_date DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS expenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            expense_type TEXT NOT NULL,
            description TEXT,
            amount REAL NOT NULL,
            expense_date DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            action TEXT,
            details TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Create default admin user
    const adminExists = await db.get('SELECT * FROM users WHERE username = ?', ['admin']);
    if (!adminExists) {
        const hashedPassword = await bcrypt.hash('admin123', 10);
        await db.run(
            'INSERT INTO users (username, password, fullname, role) VALUES (?, ?, ?, ?)',
            ['admin', hashedPassword, 'Administrator', 'admin']
        );
        console.log('Admin user created: admin / admin123');
    }
}

// Authentication middleware
function auth(req, res, next) {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    try {
        const decoded = jwt.verify(token, 'NEXTSMILE_SECRET_KEY_2024');
        req.user = decoded;
        next();
    } catch {
        res.status(401).json({ error: 'Invalid token' });
    }
}

// ============ LOGIN ============
app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    
    const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
    
    const token = jwt.sign(
        { id: user.id, username: user.username, role: user.role },
        'NEXTSMILE_SECRET_KEY_2024',
        { expiresIn: '24h' }
    );
    
    res.json({ token, user: { id: user.id, username: user.username, fullname: user.fullname, role: user.role } });
});

// ============ STOCK MANAGEMENT ============
app.get('/api/stock', auth, async (req, res) => {
    const stock = await db.all('SELECT * FROM stock ORDER BY id DESC');
    res.json(stock);
});

app.post('/api/stock', auth, async (req, res) => {
    const { product_name, quantity, buy_price, sell_price, category, sku } = req.body;
    
    const result = await db.run(
        `INSERT INTO stock (product_name, quantity, buy_price, sell_price, category, sku) 
         VALUES (?, ?, ?, ?, ?, ?)`,
        [product_name, quantity || 0, buy_price || 0, sell_price || 0, category || '', sku || null]
    );
    
    res.json({ id: result.lastID, message: 'Product added successfully' });
});

app.put('/api/stock/:id', auth, async (req, res) => {
    const { product_name, quantity, buy_price, sell_price, category, sku } = req.body;
    
    await db.run(
        `UPDATE stock SET product_name = ?, quantity = ?, buy_price = ?, sell_price = ?, category = ?, sku = ? WHERE id = ?`,
        [product_name, quantity, buy_price, sell_price, category, sku, req.params.id]
    );
    
    res.json({ message: 'Product updated successfully' });
});

app.delete('/api/stock/:id', auth, async (req, res) => {
    await db.run('DELETE FROM stock WHERE id = ?', [req.params.id]);
    res.json({ message: 'Product deleted successfully' });
});

// ============ SALES ============
app.get('/api/sales', auth, async (req, res) => {
    const sales = await db.all('SELECT * FROM sales ORDER BY sale_date DESC');
    res.json(sales);
});

app.post('/api/sales', auth, async (req, res) => {
    const { product_id, product_name, quantity, unit_price, customer_name } = req.body;
    
    const stockItem = await db.get('SELECT * FROM stock WHERE id = ?', [product_id]);
    if (stockItem && stockItem.quantity < quantity) {
        return res.status(400).json({ error: 'Insufficient stock' });
    }
    
    const buyPrice = stockItem ? stockItem.buy_price : 0;
    const profit = quantity * (unit_price - buyPrice);
    const total_amount = quantity * unit_price;
    const invoice_number = 'INV-' + Date.now();
    
    const result = await db.run(
        `INSERT INTO sales (invoice_number, product_id, product_name, quantity, unit_price, total_amount, profit, customer_name) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [invoice_number, product_id || null, product_name, quantity, unit_price, total_amount, profit, customer_name || '']
    );
    
    if (stockItem) {
        await db.run('UPDATE stock SET quantity = quantity - ? WHERE id = ?', [quantity, product_id]);
    }
    
    res.json({ id: result.lastID, invoice_number, message: 'Sale recorded' });
});

// ============ EXPENSES ============
app.get('/api/expenses', auth, async (req, res) => {
    const expenses = await db.all('SELECT * FROM expenses ORDER BY expense_date DESC');
    res.json(expenses);
});

app.post('/api/expenses', auth, async (req, res) => {
    const { expense_type, description, amount } = req.body;
    
    const result = await db.run(
        'INSERT INTO expenses (expense_type, description, amount) VALUES (?, ?, ?)',
        [expense_type, description || '', amount]
    );
    
    res.json({ id: result.lastID, message: 'Expense added' });
});

app.delete('/api/expenses/:id', auth, async (req, res) => {
    await db.run('DELETE FROM expenses WHERE id = ?', [req.params.id]);
    res.json({ message: 'Expense deleted' });
});

// ============ DASHBOARD ============
app.get('/api/dashboard', auth, async (req, res) => {
    const todaySales = await db.get(`
        SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(profit), 0) as profit 
        FROM sales WHERE DATE(sale_date) = DATE('now')
    `);
    
    const stockValue = await db.get(`
        SELECT COALESCE(SUM(quantity * buy_price), 0) as total FROM stock
    `);
    
    const monthlySales = await db.get(`
        SELECT COALESCE(SUM(profit), 0) as total 
        FROM sales WHERE strftime('%Y-%m', sale_date) = strftime('%Y-%m', 'now')
    `);
    
    const monthlyExpenses = await db.get(`
        SELECT COALESCE(SUM(amount), 0) as total 
        FROM expenses WHERE strftime('%Y-%m', expense_date) = strftime('%Y-%m', 'now')
    `);
    
    const lowStock = await db.all('SELECT * FROM stock WHERE quantity < 10 ORDER BY quantity ASC LIMIT 10');
    const recentSales = await db.all('SELECT * FROM sales ORDER BY sale_date DESC LIMIT 10');
    const totalProducts = await db.get('SELECT COUNT(*) as count FROM stock');
    
    res.json({
        today_sales: todaySales.total || 0,
        today_profit: todaySales.profit || 0,
        stock_value: stockValue.total || 0,
        net_profit: (monthlySales.total || 0) - (monthlyExpenses.total || 0),
        low_stock: lowStock,
        recent_sales: recentSales,
        total_products: totalProducts.count || 0
    });
});

// ============ REPORTS ============
app.get('/api/reports/sales', auth, async (req, res) => {
    const { period } = req.query;
    
    let query = 'SELECT * FROM sales WHERE 1=1';
    
    if (period === 'daily') {
        query += ' AND DATE(sale_date) = DATE("now")';
    } else if (period === 'weekly') {
        query += ' AND sale_date >= DATE("now", "-7 days")';
    } else if (period === 'monthly') {
        query += ' AND strftime("%Y-%m", sale_date) = strftime("%Y-%m", "now")';
    }
    
    query += ' ORDER BY sale_date DESC';
    
    const sales = await db.all(query);
    const summary = {
        total_sales: sales.reduce((s, i) => s + i.total_amount, 0),
        total_profit: sales.reduce((s, i) => s + i.profit, 0),
        count: sales.length
    };
    
    res.json({ sales, summary });
});

app.get('/api/reports/expenses', auth, async (req, res) => {
    const { period } = req.query;
    
    let query = 'SELECT * FROM expenses WHERE 1=1';
    
    if (period === 'daily') {
        query += ' AND DATE(expense_date) = DATE("now")';
    } else if (period === 'weekly') {
        query += ' AND expense_date >= DATE("now", "-7 days")';
    } else if (period === 'monthly') {
        query += ' AND strftime("%Y-%m", expense_date) = strftime("%Y-%m", "now")';
    }
    
    query += ' ORDER BY expense_date DESC';
    
    const expenses = await db.all(query);
    const summary = {
        total_expenses: expenses.reduce((s, i) => s + i.amount, 0),
        by_type: {}
    };
    
    expenses.forEach(e => {
        summary.by_type[e.expense_type] = (summary.by_type[e.expense_type] || 0) + e.amount;
    });
    
    res.json({ expenses, summary });
});

// Start server
async function start() {
    await initDB();
    app.listen(3000, '0.0.0.0', () => {
        console.log('\n========================================');
        console.log('NEXTSMILE BUSINESS MANAGEMENT SYSTEM');
        console.log('========================================');
        console.log('Server: http://localhost:3000');
        console.log('Login: admin / admin123');
        console.log('========================================\n');
    });
}

start();
