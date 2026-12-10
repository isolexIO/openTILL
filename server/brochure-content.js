// Initial public content. Existing administrator edits are never overwritten.
export const brochureContent = {
  enabled: true,
  title: 'Commerce on your terms.',
  tagline: 'Payments, point of sale, and the openTILL SMPF ecosystem.',
  description: 'Bring checkout, inventory, customer relationships, and merchant tools together. Explore openTILL Payments and the Structured Merchant Participation Framework, then talk with our team about the setup that fits your business.',
  accent_color: '#7B2FD6', secondary_color: '#0FD17A',
  cta_text: 'Talk with openTILL', cta_url: 'https://main.opentill.io/Contact',
  contact_email: 'SMPF@opentill.io', website: 'https://main.opentill.io', show_qr: true,
  sections: [
    { id:'sec_pos', icon:'ShoppingCart', title:'POS & checkout', description:'A touch-first workspace for restaurants, retailers, and service businesses.', bullets:['Product grids, departments, and barcode scanning','Carts, modifiers, and split payment workflows','Customer and kitchen display tools'] },
    { id:'sec_payments', icon:'CreditCard', title:'openTILL Payments', description:'Explore in-person, online, and mobile card acceptance with merchant guidance.', bullets:['Stripe Connect merchant onboarding','Supported reader and terminal management','Payment reporting and reconciliation tools'] },
    { id:'sec_dual', icon:'DollarSign', title:'Cash and card pricing', description:'Make cash and card prices clear at checkout.', bullets:['Cash discount and surcharge configuration','Visible pricing on receipts and displays','Review regional rules and processor requirements with our team'] },
    { id:'sec_inventory', icon:'Package', title:'Products & inventory', description:'Keep your catalog and stock information connected to the register.', bullets:['Departments, categories, and product details','Stock tracking and low-stock alerts','Menu modifiers and item eligibility tags'] },
    { id:'sec_customers', icon:'Heart', title:'Customers & loyalty', description:'Give customers a place to view their activity and stay connected.', bullets:['Customer profiles and purchase history','Customer portal and merchant connections','Loyalty and referral tracking'] },
    { id:'sec_wallet', icon:'Wallet', title:'Solana wallet', description:'Connect to the Solana ecosystem through wallet-based access.', bullets:['Solana wallet sign-in','SOL and token balance views','Wallet-signed transactions and personal custody'] },
    { id:'sec_marketplace', icon:'Cpu', title:'Marketplace & Chips', description:'Explore modular features and tools for your business.', bullets:['Feature discovery in the marketplace','Merchant-specific capabilities','Builder submission and review workflows'] },
    { id:'sec_ambassador', icon:'Building2', title:'Ambassador network', description:'Introduce merchants to openTILL and manage relationships in one place.', bullets:['Merchant recruitment and referral links','Lead lists and follow-up tracking','Shareable brochure and marketing tools'] },
    { id:'sec_builder', icon:'Code2', title:'Build with openTILL', description:'Create Chips and contribute tools to the merchant ecosystem.', bullets:['Builder profiles and documentation','Chip submissions and review','Discover the Structured Merchant Participation Framework'] },
    { id:'sec_reports', icon:'BarChart3', title:'Reports & business visibility', description:'Understand sales and day-to-day operations from your dashboard.', bullets:['Sales and payment reporting','Staff performance and time tracking','Merchant-level operational views'] },
  ],
};

export async function seedBrochure(pool) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // A named lock serializes first-run seeding across processes without replacing content.
    const [locks] = await conn.query("SELECT GET_LOCK('opentill:seed:brochure', 10) AS acquired");
    if (Number(locks[0]?.acquired) !== 1) throw new Error('Brochure initialization lock unavailable');
    const [rows] = await conn.query("SELECT id FROM entity_records WHERE entity_name='BrochureSettings' LIMIT 1 FOR UPDATE");
    if (!rows.length) {
      const record = { ...brochureContent, id:'opentill-public-brochure', created_date:new Date().toISOString(), updated_date:new Date().toISOString() };
      await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['BrochureSettings',record.id,JSON.stringify(record)]);
    }
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; }
  finally { await conn.query("SELECT RELEASE_LOCK('opentill:seed:brochure')").catch(()=>{}); conn.release(); }
}
