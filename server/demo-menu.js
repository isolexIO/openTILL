import crypto from 'node:crypto';

// Prices are sample catalog values, in dollars.
const menus = {
  restaurant: [
    ['Appetizers', ['Mozzarella Sticks', 7.5], ['Garlic Bread', 5]],
    ['Salads', ['Garden Salad', 8], ['Caesar Salad', 10]],
    ['Soups', ['Tomato Soup', 6], ['Chicken Noodle Soup', 7]],
    ['Burgers', ['Classic Burger', 12], ['Veggie Burger', 11]],
    ['Sandwiches', ['Grilled Cheese', 8], ['Turkey Club', 11]],
    ['Pizza', ['Cheese Pizza', 13], ['Pepperoni Pizza', 15]],
    ['Main Courses', ['Grilled Chicken', 18], ['Pasta Primavera', 16]],
    ['Sides', ['French Fries', 4], ['Steamed Vegetables', 5]],
    ['Desserts', ['Chocolate Cake', 7], ['Vanilla Ice Cream', 5]],
    ['Beverages', ['Lemonade', 3], ['Iced Tea', 3]],
  ],
  retail: [
    ['Produce', ['Apples (each)', 0.99], ['Bananas (each)', 0.49]],
    ['Dairy', ['Milk (half gallon)', 3.49], ['Cheddar Cheese', 4.99]],
    ['Bakery', ['White Bread', 2.99], ['Croissant', 2.49]],
    ['Meat & Seafood', ['Chicken Breast (pack)', 8.99], ['Salmon Fillet (pack)', 12.99]],
    ['Pantry', ['Pasta', 1.99], ['Rice (bag)', 3.99]],
    ['Frozen Goods', ['Frozen Pizza', 5.99], ['Frozen Peas', 2.49]],
    ['Snacks', ['Potato Chips', 3.49], ['Granola Bar', 1.49]],
    ['Beverages', ['Bottled Water', 1.29], ['Orange Juice', 4.49]],
    ['Household', ['Paper Towels', 5.99], ['Dish Soap', 3.49]],
    ['Personal Care', ['Hand Soap', 2.99], ['Toothpaste', 3.99]],
  ],
};
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const fail = (status, message) => Object.assign(new Error(message), { status });
const demoId = (...parts) => `demo_${crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;

export function demoMenuInput(body = {}) {
  const merchantId = typeof body.merchant_id === 'string' ? body.merchant_id.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const menuType = body.menu_type ?? 'restaurant';
  if ((!merchantId && !email) || merchantId.length > 100 ||
      (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) ||
      !Object.hasOwn(menus, menuType)) throw fail(400, 'Provide a merchant ID or valid email and a restaurant or retail menu_type');
  return { merchantId, email, menuType };
}

export async function setupDemoMenu(pool, body, actorId, ip) {
  const { merchantId, email, menuType } = demoMenuInput(body);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let resolvedId = merchantId;
    if (!resolvedId) {
      const [rows] = await conn.query("SELECT id,record_json FROM entity_records WHERE entity_name='Merchant'");
      const matches = rows.filter(row => {
        const merchant = parse(row.record_json);
        return [merchant.owner_email, merchant.email, merchant.contact_email]
          .some(value => typeof value === 'string' && value.trim().toLowerCase() === email);
      });
      if (!matches.length) throw fail(404, 'Merchant not found');
      if (matches.length > 1) throw fail(409, 'Multiple merchants use this email; provide merchant_id');
      resolvedId = matches[0].id;
    }
    // Serialize setup requests for this merchant, and keep catalog + audit atomic.
    const [rows] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? FOR UPDATE", [resolvedId]);
    if (!rows.length) throw fail(404, 'Merchant not found');
    const merchant = parse(rows[0].record_json);
    if (email && ![merchant.owner_email, merchant.email, merchant.contact_email].some(value =>
      typeof value === 'string' && value.trim().toLowerCase() === email)) throw fail(400, 'Merchant ID and email do not match');
    const [catalog] = await conn.query("SELECT entity_name,record_json FROM entity_records WHERE entity_name IN ('Department','Product') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? FOR UPDATE", [resolvedId]);
    const existing = catalog.map(row => ({ entity: row.entity_name, record: parse(row.record_json) }));
    const stats = { departments: 0, products: 0 };
    const now = new Date().toISOString();
    const insert = async (entity, data) => {
      if (existing.some(item => item.entity === entity && (item.record.id === data.id ||
        (String(item.record.name).toLowerCase() === data.name.toLowerCase() &&
          (entity === 'Department' || item.record.department === data.department))))) return;
      const record = { ...data, merchant_id: resolvedId, is_demo: true, is_active: true,
        created_date: now, updated_date: now };
      await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', [entity, record.id, JSON.stringify(record)]);
      stats[entity === 'Department' ? 'departments' : 'products']++;
    };
    let displayOrder = existing.filter(item => item.entity === 'Department')
      .reduce((max, item) => Math.max(max, Number(item.record.display_order) || 0), -1) + 1;
    for (const [department, ...products] of menus[menuType]) {
      await insert('Department', { id: demoId(resolvedId, 'Department', department),
        name: department, display_order: displayOrder++, color: '#6366f1', description: 'Demo department' });
      for (const [name, price] of products) {
        await insert('Product', { id: demoId(resolvedId, 'Product', department, name), name, price,
          department, description: 'Demo product', pos_mode: [menuType], stock_quantity: 100,
          low_stock_alert: 10, tax_rate: 0, pricing_type: 'fixed', modifiers: [],
          ebt_eligible: false, age_restricted: false, tippable: menuType === 'restaurant' });
      }
    }
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
      [actorId, 'demo_menu_setup', 'Merchant', resolvedId, ip, JSON.stringify({ menu_type: menuType, stats })]);
    await conn.commit();
    return { success: true, merchant_id: resolvedId, menu_type: menuType, stats,
      message: `Demo menu ready. Created ${stats.departments} departments and ${stats.products} products. Existing items were preserved.` };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }
}
