const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const bcrypt = require('bcryptjs');

async function setupDatabase() {
    console.log('📦 Creating database...');
    
    const db = await open({
        filename: './business.db',
        driver: sqlite3.Database
    });

    // Create all tables
    console.log('📋 Creating tables...');
    
    await db.exec(`
        -- Users table
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            fullname TEXT NOT NULL,
            role TEXT DEFAULT 'admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        -- Stock table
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

        -- Sales table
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

        -- Expenses table
        CREATE TABLE IF NOT EXISTS expenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            expense_type TEXT NOT NULL,
            description TEXT,
            amount REAL NOT NULL,
            expense_date DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        -- Activity logs table
        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            action TEXT,
            details TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    console.log('✅ Tables created successfully!');

    // Create admin user
    console.log('👤 Creating admin user...');
    
    const adminExists = await db.get('SELECT * FROM users WHERE username = ?', ['admin']);
    if (!adminExists) {
        const hashedPassword = await bcrypt.hash('admin123', 10);
        await db.run(
            'INSERT INTO users (username, password, fullname, role) VALUES (?, ?, ?, ?)',
            ['admin', hashedPassword, 'Administrator', 'admin']
        );
        console.log('✅ Admin user created: admin / admin123');
    } else {
        console.log('✅ Admin user already exists');
    }

    // Insert sample products
    console.log('📦 Adding sample products...');
    
    const sampleProducts = [
        { name: 'Lenovo Laptop', qty: 15, buy: 650000, sell: 850000, category: 'Electronics' },
        { name: 'HP Laptop', qty: 8, buy: 700000, sell: 900000, category: 'Electronics' },
        { name: 'Smartphone Samsung', qty: 25, buy: 350000, sell: 450000, category: 'Electronics' },
        { name: 'Smartphone iPhone', qty: 5, buy: 800000, sell: 1200000, category: 'Electronics' },
        { name: 'Wireless Mouse', qty: 50, buy: 15000, sell: 25000, category: 'Accessories' },
        { name: 'Keyboard', qty: 30, buy: 25000, sell: 45000, category: 'Accessories' },
        { name: 'Monitor 24 inch', qty: 12, buy: 180000, sell: 250000, category: 'Electronics' },
        { name: 'Printer', qty: 4, buy: 250000, sell: 350000, category: 'Office Equipment' },
        { name: 'Office Chair', qty: 20, buy: 80000, sell: 120000, category: 'Furniture' },
        { name: 'Desk', qty: 10, buy: 150000, sell: 250000, category: 'Furniture' }
    ];

    for (const product of sampleProducts) {
        await db.run(
            'INSERT INTO stock (product_name, quantity, buy_price, sell_price, category) VALUES (?, ?, ?, ?, ?)',
            [product.name, product.qty, product.buy, product.sell, product.category]
        );
    }
    console.log(`✅ Added ${sampleProducts.length} sample products`);

    // Insert sample expenses
    console.log('💰 Adding sample expenses...');
    
    const sampleExpenses = [
        { type: 'Rent', desc: 'Office rent for May', amount: 500000 },
        { type: 'Utilities', desc: 'Electricity bill', amount: 150000 },
        { type: 'Utilities', desc: 'Internet and Water', amount: 100000 },
        { type: 'Salaries', desc: 'Staff salaries', amount: 1200000 },
        { type: 'Transport', desc: 'Fuel and maintenance', amount: 200000 },
        { type: 'Marketing', desc: 'Social media ads', amount: 100000 }
    ];

    for (const expense of sampleExpenses) {
        await db.run(
            'INSERT INTO expenses (expense_type, description, amount) VALUES (?, ?, ?)',
            [expense.type, expense.desc, expense.amount]
        );
    }
    console.log(`✅ Added ${sampleExpenses.length} sample expenses`);

    // Insert sample sales
    console.log('📊 Adding sample sales records...');
    
    const products = await db.all('SELECT * FROM stock');
    const sampleSales = [
        { product: 'Lenovo Laptop', qty: 2, price: 850000, customer: 'John Doe' },
        { product: 'Smartphone Samsung', qty: 5, price: 450000, customer: 'Jane Smith' },
        { product: 'Wireless Mouse', qty: 10, price: 25000, customer: 'Peter Jones' },
        { product: 'HP Laptop', qty: 1, price: 900000, customer: 'Mary Brown' },
        { product: 'Monitor 24 inch', qty: 3, price: 250000, customer: 'James Wilson' }
    ];

    for (const sale of sampleSales) {
        const product = products.find(p => p.product_name === sale.product);
        if (product) {
            const total = sale.qty * sale.price;
            const profit = sale.qty * (sale.price - product.buy_price);
            const invoice = 'INV-' + Date.now() + Math.floor(Math.random() * 1000);
            
            await db.run(
                `INSERT INTO sales (invoice_number, product_id, product_name, quantity, unit_price, total_amount, profit, customer_name) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [invoice, product.id, sale.product, sale.qty, sale.price, total, profit, sale.customer]
            );
            
            // Update stock
            await db.run('UPDATE stock SET quantity = quantity - ? WHERE id = ?', [sale.qty, product.id]);
        }
    }
    console.log(`✅ Added ${sampleSales.length} sample sales`);

    // Show summary
    console.log('\n========================================');
    console.log('📊 DATABASE SUMMARY');
    console.log('========================================');
    
    const productCount = await db.get('SELECT COUNT(*) as count FROM stock');
    const saleCount = await db.get('SELECT COUNT(*) as count FROM sales');
    const expenseCount = await db.get('SELECT COUNT(*) as count FROM expenses');
    const stockValue = await db.get('SELECT SUM(quantity * buy_price) as total FROM stock');
    
    console.log(`📦 Products: ${productCount.count}`);
    console.log(`💰 Sales: ${saleCount.count}`);
    console.log(`💸 Expenses: ${expenseCount.count}`);
    console.log(`💵 Stock Value: TZS ${(stockValue.total || 0).toLocaleString()}`);
    
    console.log('\n========================================');
    console.log('✅ DATABASE SETUP COMPLETE!');
    console.log('========================================');
    console.log('🔐 Login: admin / admin123');
    console.log('========================================\n');
    
    await db.close();
}

setupDatabase().catch(console.error);
