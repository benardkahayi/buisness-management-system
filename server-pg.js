const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

async function initDB() {
    const client = await pool.connect();
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                fullname TEXT NOT NULL,
                role TEXT DEFAULT 'admin',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS stock (
                id SERIAL PRIMARY KEY,
                product_name TEXT NOT NULL,
                quantity INTEGER DEFAULT 0,
                buy_price REAL DEFAULT 0,
                sell_price REAL DEFAULT 0,
                category TEXT,
                sku TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS sales (
                id SERIAL PRIMARY KEY,
                invoice_number TEXT UNIQUE NOT NULL,
                product_id INTEGER,
                product_name TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                total_amount REAL NOT NULL,
                profit REAL NOT NULL,
                customer_name TEXT,
                sale_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS expenses (
                id SERIAL PRIMARY KEY,
                expense_type TEXT NOT NULL,
                description TEXT,
                amount REAL NOT NULL,
                expense_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('Tables created');

        const adminCheck = await client.query('SELECT * FROM users WHERE username = $1', ['admin']);
        if (adminCheck.rows.length === 0) {
            const hashedPassword = await bcrypt.hash('admin123', 10);
            await client.query(
                'INSERT INTO users (username, password, fullname, role) VALUES ($1, $2, $3, $4)',
                ['admin', hashedPassword, 'Administrator', 'admin']
            );
            console.log('Admin user created: admin / admin123');
        }
    } finally {
        client.release();
    }
}

function auth(req, res, next) {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try {
        jwt.verify(token, 'SECRET_KEY');
        next();
    } catch {
        res.status(401).json({ error: 'Invalid token' });
    }
}

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    const result = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user.id, username: user.username }, 'SECRET_KEY', { expiresIn: '24h' });
    res.json({ token, user: { id: user.id, username: user.username, fullname: user.fullname } });
});

app.get('/api/stock', auth, async (req, res) => {
    const result = await pool.query('SELECT * FROM stock ORDER BY id DESC');
    res.json(result.rows);
});

app.post('/api/stock', auth, async (req, res) => {
    const { product_name, quantity, buy_price, sell_price, category, sku } = req.body;
    const result = await pool.query(
        'INSERT INTO stock (product_name, quantity, buy_price, sell_price, category, sku) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [product_name, quantity || 0, buy_price || 0, sell_price || 0, category || '', sku || null]
    );
    res.json({ id: result.rows[0].id });
});

app.put('/api/stock/:id', auth, async (req, res) => {
    const { product_name, quantity, buy_price, sell_price, category, sku } = req.body;
    await pool.query(
        'UPDATE stock SET product_name = $1, quantity = $2, buy_price = $3, sell_price = $4, category = $5, sku = $6 WHERE id = $7',
        [product_name, quantity, buy_price, sell_price, category, sku, req.params.id]
    );
    res.json({ message: 'Updated' });
});

app.delete('/api/stock/:id', auth, async (req, res) => {
    await pool.query('DELETE FROM stock WHERE id = $1', [req.params.id]);
    res.json({ message: 'Deleted' });
});

app.get('/api/sales', auth, async (req, res) => {
    const result = await pool.query('SELECT * FROM sales ORDER BY sale_date DESC');
    res.json(result.rows);
});

app.post('/api/sales', auth, async (req, res) => {
    const { product_id, product_name, quantity, unit_price, customer_name } = req.body;
    const stockResult = await pool.query('SELECT * FROM stock WHERE id = $1', [product_id]);
    const stockItem = stockResult.rows[0];
    if (stockItem && stockItem.quantity < quantity) {
        return res.status(400).json({ error: 'Insufficient stock' });
    }
    const buyPrice = stockItem ? stockItem.buy_price : 0;
    const profit = quantity * (unit_price - buyPrice);
    const total = quantity * unit_price;
    const invoice = 'INV-' + Date.now();
    await pool.query(
        'INSERT INTO sales (invoice_number, product_id, product_name, quantity, unit_price, total_amount, profit, customer_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [invoice, product_id, product_name, quantity, unit_price, total, profit, customer_name || '']
    );
    if (stockItem) {
        await pool.query('UPDATE stock SET quantity = quantity - $1 WHERE id = $2', [quantity, product_id]);
    }
    res.json({ invoice_number: invoice });
});

app.get('/api/expenses', auth, async (req, res) => {
    const result = await pool.query('SELECT * FROM expenses ORDER BY expense_date DESC');
    res.json(result.rows);
});

app.post('/api/expenses', auth, async (req, res) => {
    const { expense_type, description, amount } = req.body;
    const result = await pool.query(
        'INSERT INTO expenses (expense_type, description, amount) VALUES ($1, $2, $3) RETURNING id',
        [expense_type, description || '', amount]
    );
    res.json({ id: result.rows[0].id });
});

app.delete('/api/expenses/:id', auth, async (req, res) => {
    await pool.query('DELETE FROM expenses WHERE id = $1', [req.params.id]);
    res.json({ message: 'Deleted' });
});

app.get('/api/dashboard', auth, async (req, res) => {
    const todaySales = await pool.query(`SELECT COALESCE(SUM(total_amount), 0) as total FROM sales WHERE DATE(sale_date) = CURRENT_DATE`);
    const stockValue = await pool.query(`SELECT COALESCE(SUM(quantity * buy_price), 0) as total FROM stock`);
    const monthlyProfit = await pool.query(`SELECT COALESCE(SUM(profit), 0) as total FROM sales WHERE DATE_TRUNC('month', sale_date) = DATE_TRUNC('month', CURRENT_DATE)`);
    const lowStock = await pool.query('SELECT * FROM stock WHERE quantity < 10 LIMIT 10');
    const recentSales = await pool.query('SELECT * FROM sales ORDER BY sale_date DESC LIMIT 10');
    res.json({
        today_sales: todaySales.rows[0].total,
        stock_value: stockValue.rows[0].total,
        net_profit: monthlyProfit.rows[0].total,
        low_stock: lowStock.rows,
        recent_sales: recentSales.rows
    });
});

async function start() {
    await initDB();
    const PORT = process.env.PORT || 10000;
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`Server running on port ${PORT}`);
        console.log('Login: admin / admin123');
    });
}

start();
