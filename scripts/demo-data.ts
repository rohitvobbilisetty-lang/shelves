// Demo café: "Kaapi House" — Indiranagar (full café) + HSR Layout (coffee kiosk), Bengaluru. INR.
// Units: stock_unit is what staff count in. purchase_factor = stock units per purchase unit.

export const DEMO_PASSWORD = "shelves-demo";

export const users = [
  { key: "owner", email: "owner@kaapi.example", name: "Meera Rao" },
  { key: "manager", email: "manager@kaapi.example", name: "Arjun Menon" },
  { key: "barista", email: "barista@kaapi.example", name: "Priya Nair" },
  { key: "chef", email: "chef@kaapi.example", name: "Ravi Kumar" },
  { key: "floor", email: "floor@kaapi.example", name: "Sana Sheikh" },
  { key: "housekeeping", email: "housekeeping@kaapi.example", name: "Joseph D'Souza" },
  { key: "kiosk", email: "kiosk@kaapi.example", name: "Kavya Iyer" },
  // the person who sells SHELVES licences: creates cafés and their owner logins
  { key: "admin", email: "admin@shelves.example", name: "SHELVES admin" },
] as const;

export type DeptKey = "coffee" | "kitchen" | "floor" | "housekeeping" | "kiosk";

export const locations: Record<DeptKey, { key: string; name: string; kind: string }[]> = {
  coffee: [
    { key: "bar", name: "Espresso bar", kind: "counter" },
    { key: "barfridge", name: "Bar fridge", kind: "refrigerator" },
    { key: "coffeestore", name: "Coffee dry store", kind: "shelf" },
  ],
  kitchen: [
    { key: "chiller", name: "Walk-in chiller", kind: "refrigerator" },
    { key: "freezer", name: "Freezer", kind: "freezer" },
    { key: "drystore", name: "Kitchen dry store", kind: "storage_room" },
    { key: "line", name: "Cooking line", kind: "kitchen" },
  ],
  floor: [
    { key: "cabinet", name: "Serviceware cabinet", kind: "cabinet" },
    { key: "frontcounter", name: "Front counter", kind: "counter" },
  ],
  housekeeping: [{ key: "hkstore", name: "Housekeeping storeroom", kind: "storage_room" }],
  kiosk: [
    { key: "kioskbar", name: "Kiosk bar", kind: "counter" },
    { key: "kioskfridge", name: "Kiosk fridge", kind: "refrigerator" },
  ],
};

export const suppliers = [
  { key: "roaster", name: "Malnad Coffee Roasters", tax_id: "29AAKCM4821F1Z5", aliases: ["Malnad Roasters Pvt Ltd"] },
  { key: "dairy", name: "Fresh Farm Dairy Co.", tax_id: "29AAFCF7712K1Z2", aliases: ["FreshFarm Dairy"] },
  { key: "produce", name: "GreenLeaf Produce", tax_id: "29ABHPG3390L1Z8", aliases: [] },
  { key: "hospitality", name: "Metro Hospitality Supplies", tax_id: "29AAGCM9921P1ZQ", aliases: ["Metro Hospitality"] },
  { key: "packaging", name: "Deccan Packaging Works", tax_id: "29AADFD1182R1Z1", aliases: [] },
  { key: "cleaning", name: "CleanPro Housekeeping Supplies", tax_id: "29AAICC5530M1Z4", aliases: ["Clean Pro"] },
  { key: "grocer", name: "Bharat Wholesale Grocers", tax_id: "29AAAFB6624H1Z9", aliases: [] },
] as const;

type Kind = "perishable" | "non_perishable" | "beverage" | "serviceware" | "consumable" | "packaging" | "equipment";

export interface DemoItem {
  sku: string;
  name: string;
  kind: Kind;
  sub?: string;                 // subcategory name
  stock_unit: string;
  allow_decimal?: boolean;
  purchase_unit: string;
  purchase_factor: number;
  consumption_unit?: string;
  consumption_factor?: number;
  price: number;                // per purchase unit, INR
  supplier: (typeof suppliers)[number]["key"];
  dept: DeptKey;
  loc: string;
  min: number;
  par: number;
  opening: number;              // stock units
  dailyUse: number;             // stock units per day (for simulated history)
  expiry?: boolean;
  batch?: boolean;
  condition?: boolean;
  assets?: string[];
  approval?: boolean;
  alsoKiosk?: { loc: string; min: number; par: number; opening: number; dailyUse: number };
}

export const items: DemoItem[] = [
  // ── Coffee ───────────────────────────────────────────────────────────────
  { sku: "COF-001", name: "Espresso beans – House blend", kind: "non_perishable", sub: "Coffee", stock_unit: "kg", purchase_unit: "1 kg bag", purchase_factor: 1, consumption_unit: "g", consumption_factor: 0.001, price: 1450, supplier: "roaster", dept: "coffee", loc: "coffeestore", min: 4, par: 12, opening: 10, dailyUse: 1.4, batch: true, alsoKiosk: { loc: "kioskbar", min: 2, par: 5, opening: 4, dailyUse: 0.6 } },
  { sku: "COF-002", name: "Single origin beans – Attikan Estate", kind: "non_perishable", sub: "Coffee", stock_unit: "kg", purchase_unit: "1 kg bag", purchase_factor: 1, consumption_unit: "g", consumption_factor: 0.001, price: 1980, supplier: "roaster", dept: "coffee", loc: "coffeestore", min: 1, par: 4, opening: 3, dailyUse: 0.3, batch: true },
  { sku: "COF-003", name: "Decaf beans – Swiss water", kind: "non_perishable", sub: "Coffee", stock_unit: "kg", purchase_unit: "1 kg bag", purchase_factor: 1, consumption_unit: "g", consumption_factor: 0.001, price: 1720, supplier: "roaster", dept: "coffee", loc: "coffeestore", min: 0.5, par: 2, opening: 1.5, dailyUse: 0.08 },
  { sku: "COF-004", name: "Whole milk", kind: "perishable", sub: "Dairy", stock_unit: "L", purchase_unit: "crate (12 × 1 L)", purchase_factor: 12, consumption_unit: "ml", consumption_factor: 0.001, price: 672, supplier: "dairy", dept: "coffee", loc: "barfridge", min: 12, par: 36, opening: 30, dailyUse: 14, expiry: true, alsoKiosk: { loc: "kioskfridge", min: 6, par: 18, opening: 14, dailyUse: 6 } },
  { sku: "COF-005", name: "Oat milk – Barista edition", kind: "perishable", sub: "Dairy alternatives", stock_unit: "L", purchase_unit: "case (6 × 1 L)", purchase_factor: 6, consumption_unit: "ml", consumption_factor: 0.001, price: 1500, supplier: "grocer", dept: "coffee", loc: "barfridge", min: 6, par: 18, opening: 14, dailyUse: 2.2, expiry: true, alsoKiosk: { loc: "kioskfridge", min: 3, par: 6, opening: 5, dailyUse: 0.8 } },
  { sku: "COF-006", name: "Almond milk", kind: "perishable", sub: "Dairy alternatives", stock_unit: "L", purchase_unit: "case (6 × 1 L)", purchase_factor: 6, consumption_unit: "ml", consumption_factor: 0.001, price: 1620, supplier: "grocer", dept: "coffee", loc: "barfridge", min: 3, par: 9, opening: 7, dailyUse: 0.9, expiry: true },
  { sku: "COF-007", name: "Vanilla syrup 750 ml", kind: "beverage", sub: "Syrups", stock_unit: "bottle", purchase_unit: "bottle", purchase_factor: 1, price: 620, supplier: "grocer", dept: "coffee", loc: "bar", min: 2, par: 6, opening: 5, dailyUse: 0.35 },
  { sku: "COF-008", name: "Hazelnut syrup 750 ml", kind: "beverage", sub: "Syrups", stock_unit: "bottle", purchase_unit: "bottle", purchase_factor: 1, price: 620, supplier: "grocer", dept: "coffee", loc: "bar", min: 2, par: 6, opening: 4, dailyUse: 0.25 },
  { sku: "COF-009", name: "Caramel sauce 1 kg", kind: "beverage", sub: "Syrups", stock_unit: "bottle", purchase_unit: "bottle", purchase_factor: 1, price: 540, supplier: "grocer", dept: "coffee", loc: "bar", min: 1, par: 4, opening: 3, dailyUse: 0.2 },
  { sku: "COF-010", name: "Cocoa powder", kind: "non_perishable", sub: "Coffee", stock_unit: "kg", purchase_unit: "1 kg pack", purchase_factor: 1, price: 980, supplier: "grocer", dept: "coffee", loc: "coffeestore", min: 0.5, par: 2, opening: 1.6, dailyUse: 0.06 },
  { sku: "COF-011", name: "Masala chai concentrate", kind: "beverage", sub: "Tea", stock_unit: "L", purchase_unit: "1 L bottle", purchase_factor: 1, price: 450, supplier: "grocer", dept: "coffee", loc: "barfridge", min: 2, par: 6, opening: 5, dailyUse: 0.7, expiry: true },
  { sku: "COF-012", name: "Cold brew concentrate", kind: "perishable", sub: "Coffee", stock_unit: "L", purchase_unit: "5 L keg", purchase_factor: 5, price: 2400, supplier: "roaster", dept: "coffee", loc: "barfridge", min: 3, par: 10, opening: 8, dailyUse: 1.1, expiry: true },
  { sku: "COF-013", name: "Bottled water 500 ml", kind: "beverage", sub: "Water", stock_unit: "bottle", allow_decimal: false, purchase_unit: "case (24)", purchase_factor: 24, price: 336, supplier: "grocer", dept: "coffee", loc: "barfridge", min: 24, par: 72, opening: 60, dailyUse: 7 },
  { sku: "COF-014", name: "Brown sugar sachets", kind: "consumable", sub: "Condiments", stock_unit: "sachet", allow_decimal: false, purchase_unit: "box (1000)", purchase_factor: 1000, price: 650, supplier: "grocer", dept: "coffee", loc: "bar", min: 300, par: 1500, opening: 1200, dailyUse: 60 },
  { sku: "COF-015", name: "Takeaway cup 8 oz", kind: "packaging", sub: "Cups & lids", stock_unit: "pc", allow_decimal: false, purchase_unit: "case (1000)", purchase_factor: 1000, price: 3200, supplier: "packaging", dept: "coffee", loc: "coffeestore", min: 300, par: 1500, opening: 1100, dailyUse: 55, alsoKiosk: { loc: "kioskbar", min: 200, par: 800, opening: 600, dailyUse: 40 } },
  { sku: "COF-016", name: "Takeaway cup 12 oz", kind: "packaging", sub: "Cups & lids", stock_unit: "pc", allow_decimal: false, purchase_unit: "case (1000)", purchase_factor: 1000, price: 3900, supplier: "packaging", dept: "coffee", loc: "coffeestore", min: 300, par: 1500, opening: 900, dailyUse: 48 },
  { sku: "COF-017", name: "Sip lid 80 mm", kind: "packaging", sub: "Cups & lids", stock_unit: "pc", allow_decimal: false, purchase_unit: "case (1000)", purchase_factor: 1000, price: 1450, supplier: "packaging", dept: "coffee", loc: "coffeestore", min: 400, par: 2000, opening: 1700, dailyUse: 95 },
  { sku: "COF-018", name: "Milk pitcher 600 ml", kind: "serviceware", sub: "Bar tools", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 1150, supplier: "hospitality", dept: "coffee", loc: "bar", min: 4, par: 6, opening: 6, dailyUse: 0, condition: true },
  { sku: "COF-019", name: "Espresso machine – 2 group", kind: "equipment", sub: "Machines", stock_unit: "unit", allow_decimal: false, purchase_unit: "unit", purchase_factor: 1, price: 420000, supplier: "hospitality", dept: "coffee", loc: "bar", min: 0, par: 1, opening: 1, dailyUse: 0, assets: ["KH-EQ-001"], approval: true },
  { sku: "COF-020", name: "Coffee grinder – on demand", kind: "equipment", sub: "Machines", stock_unit: "unit", allow_decimal: false, purchase_unit: "unit", purchase_factor: 1, price: 68000, supplier: "hospitality", dept: "coffee", loc: "bar", min: 0, par: 2, opening: 2, dailyUse: 0, assets: ["KH-EQ-002", "KH-EQ-003"], approval: true },

  // ── Kitchen ──────────────────────────────────────────────────────────────
  { sku: "KIT-001", name: "Sourdough loaf", kind: "perishable", sub: "Bakery", stock_unit: "loaf", allow_decimal: false, purchase_unit: "loaf", purchase_factor: 1, price: 180, supplier: "grocer", dept: "kitchen", loc: "line", min: 4, par: 12, opening: 10, dailyUse: 6, expiry: true },
  { sku: "KIT-002", name: "Eggs", kind: "perishable", sub: "Dairy & eggs", stock_unit: "egg", allow_decimal: false, purchase_unit: "tray (30)", purchase_factor: 30, price: 210, supplier: "produce", dept: "kitchen", loc: "chiller", min: 60, par: 180, opening: 150, dailyUse: 42, expiry: true },
  { sku: "KIT-003", name: "Butter – unsalted", kind: "perishable", sub: "Dairy & eggs", stock_unit: "kg", purchase_unit: "500 g block", purchase_factor: 0.5, price: 285, supplier: "dairy", dept: "kitchen", loc: "chiller", min: 2, par: 6, opening: 5, dailyUse: 0.6, expiry: true },
  { sku: "KIT-004", name: "Mozzarella", kind: "perishable", sub: "Dairy & eggs", stock_unit: "kg", purchase_unit: "2 kg block", purchase_factor: 2, price: 1120, supplier: "dairy", dept: "kitchen", loc: "chiller", min: 2, par: 6, opening: 5, dailyUse: 0.7, expiry: true },
  { sku: "KIT-005", name: "Paneer", kind: "perishable", sub: "Dairy & eggs", stock_unit: "kg", purchase_unit: "1 kg pack", purchase_factor: 1, price: 380, supplier: "dairy", dept: "kitchen", loc: "chiller", min: 1, par: 4, opening: 3, dailyUse: 0.5, expiry: true },
  { sku: "KIT-006", name: "Avocado (Hass)", kind: "perishable", sub: "Produce", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 95, supplier: "produce", dept: "kitchen", loc: "chiller", min: 10, par: 30, opening: 24, dailyUse: 7, expiry: true },
  { sku: "KIT-007", name: "Tomatoes", kind: "perishable", sub: "Produce", stock_unit: "kg", purchase_unit: "kg", purchase_factor: 1, price: 42, supplier: "produce", dept: "kitchen", loc: "chiller", min: 3, par: 10, opening: 8, dailyUse: 1.8, expiry: true },
  { sku: "KIT-008", name: "Fresh basil", kind: "perishable", sub: "Produce", stock_unit: "bunch", allow_decimal: false, purchase_unit: "bunch", purchase_factor: 1, price: 35, supplier: "produce", dept: "kitchen", loc: "chiller", min: 3, par: 8, opening: 6, dailyUse: 1.5, expiry: true },
  { sku: "KIT-009", name: "Chicken breast – boneless", kind: "perishable", sub: "Meat", stock_unit: "kg", purchase_unit: "kg", purchase_factor: 1, price: 330, supplier: "produce", dept: "kitchen", loc: "freezer", min: 3, par: 10, opening: 8, dailyUse: 1.3, expiry: true, batch: true },
  { sku: "KIT-010", name: "Croissant dough – frozen", kind: "perishable", sub: "Bakery", stock_unit: "pc", allow_decimal: false, purchase_unit: "box (60)", purchase_factor: 60, price: 2700, supplier: "grocer", dept: "kitchen", loc: "freezer", min: 30, par: 120, opening: 90, dailyUse: 18, expiry: true },
  { sku: "KIT-011", name: "All-purpose flour (maida)", kind: "non_perishable", sub: "Dry goods", stock_unit: "kg", purchase_unit: "25 kg sack", purchase_factor: 25, price: 1050, supplier: "grocer", dept: "kitchen", loc: "drystore", min: 5, par: 30, opening: 22, dailyUse: 1.2 },
  { sku: "KIT-012", name: "Basmati rice", kind: "non_perishable", sub: "Dry goods", stock_unit: "kg", purchase_unit: "5 kg bag", purchase_factor: 5, price: 640, supplier: "grocer", dept: "kitchen", loc: "drystore", min: 5, par: 20, opening: 14, dailyUse: 1 },
  { sku: "KIT-013", name: "Extra virgin olive oil", kind: "non_perishable", sub: "Oils", stock_unit: "L", purchase_unit: "5 L tin", purchase_factor: 5, price: 4250, supplier: "grocer", dept: "kitchen", loc: "drystore", min: 2, par: 10, opening: 7, dailyUse: 0.45 },
  { sku: "KIT-014", name: "Sunflower oil", kind: "non_perishable", sub: "Oils", stock_unit: "L", purchase_unit: "15 L can", purchase_factor: 15, price: 2250, supplier: "grocer", dept: "kitchen", loc: "drystore", min: 5, par: 30, opening: 20, dailyUse: 1.6 },
  { sku: "KIT-015", name: "Nitrile gloves (M)", kind: "consumable", sub: "Kitchen consumables", stock_unit: "box", allow_decimal: false, purchase_unit: "box (100)", purchase_factor: 1, price: 520, supplier: "hospitality", dept: "kitchen", loc: "drystore", min: 2, par: 8, opening: 6, dailyUse: 0.4 },
  { sku: "KIT-016", name: "Cling film roll 300 m", kind: "consumable", sub: "Kitchen consumables", stock_unit: "roll", allow_decimal: false, purchase_unit: "roll", purchase_factor: 1, price: 890, supplier: "hospitality", dept: "kitchen", loc: "drystore", min: 1, par: 4, opening: 3, dailyUse: 0.12 },
  { sku: "KIT-017", name: "Chef's knife 8\"", kind: "equipment", sub: "Smallwares", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 6400, supplier: "hospitality", dept: "kitchen", loc: "line", min: 2, par: 4, opening: 4, dailyUse: 0, condition: true },
  { sku: "KIT-018", name: "Combi oven – 6 tray", kind: "equipment", sub: "Machines", stock_unit: "unit", allow_decimal: false, purchase_unit: "unit", purchase_factor: 1, price: 560000, supplier: "hospitality", dept: "kitchen", loc: "line", min: 0, par: 1, opening: 1, dailyUse: 0, assets: ["KH-EQ-010"], approval: true },

  // ── Floor ────────────────────────────────────────────────────────────────
  { sku: "FLR-001", name: "Cappuccino Cup 180ml", kind: "serviceware", sub: "Cups", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 240, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 36, par: 60, opening: 60, dailyUse: 0.3, condition: true },
  { sku: "FLR-002", name: "Saucer for 180ml cup", kind: "serviceware", sub: "Cups", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 150, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 36, par: 60, opening: 60, dailyUse: 0.25, condition: true },
  { sku: "FLR-003", name: "Latte glass 300ml", kind: "serviceware", sub: "Glassware", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 185, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 24, par: 48, opening: 48, dailyUse: 0.4, condition: true },
  { sku: "FLR-004", name: "Dinner plate 10\"", kind: "serviceware", sub: "Plates", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 350, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 30, par: 50, opening: 50, dailyUse: 0.2, condition: true },
  { sku: "FLR-005", name: "Side plate 7\"", kind: "serviceware", sub: "Plates", stock_unit: "pc", allow_decimal: false, purchase_unit: "pc", purchase_factor: 1, price: 210, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 30, par: 50, opening: 48, dailyUse: 0.2, condition: true },
  { sku: "FLR-006", name: "Teaspoon – stainless", kind: "serviceware", sub: "Cutlery", stock_unit: "pc", allow_decimal: false, purchase_unit: "dozen", purchase_factor: 12, price: 540, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 48, par: 96, opening: 92, dailyUse: 0.5, condition: true },
  { sku: "FLR-007", name: "Dinner fork – stainless", kind: "serviceware", sub: "Cutlery", stock_unit: "pc", allow_decimal: false, purchase_unit: "dozen", purchase_factor: 12, price: 720, supplier: "hospitality", dept: "floor", loc: "cabinet", min: 36, par: 72, opening: 70, dailyUse: 0.3, condition: true },
  { sku: "FLR-008", name: "Paper napkins (pack of 100)", kind: "consumable", sub: "Table consumables", stock_unit: "pack", allow_decimal: false, purchase_unit: "carton (40 packs)", purchase_factor: 40, price: 2200, supplier: "packaging", dept: "floor", loc: "frontcounter", min: 10, par: 40, opening: 32, dailyUse: 2.2 },
  { sku: "FLR-009", name: "Kraft takeaway bag – medium", kind: "packaging", sub: "Bags", stock_unit: "pc", allow_decimal: false, purchase_unit: "bundle (500)", purchase_factor: 500, price: 2100, supplier: "packaging", dept: "floor", loc: "frontcounter", min: 100, par: 500, opening: 420, dailyUse: 22 },

  // ── Housekeeping ─────────────────────────────────────────────────────────
  { sku: "HSK-001", name: "Floor cleaner concentrate", kind: "consumable", sub: "Chemicals", stock_unit: "L", purchase_unit: "5 L can", purchase_factor: 5, price: 1350, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 5, par: 20, opening: 15, dailyUse: 0.6 },
  { sku: "HSK-002", name: "Dishwash liquid", kind: "consumable", sub: "Chemicals", stock_unit: "L", purchase_unit: "5 L can", purchase_factor: 5, price: 980, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 5, par: 20, opening: 16, dailyUse: 0.9 },
  { sku: "HSK-003", name: "Hand wash refill", kind: "consumable", sub: "Chemicals", stock_unit: "L", purchase_unit: "5 L can", purchase_factor: 5, price: 760, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 3, par: 10, opening: 8, dailyUse: 0.3 },
  { sku: "HSK-004", name: "Surface sanitiser", kind: "consumable", sub: "Chemicals", stock_unit: "L", purchase_unit: "5 L can", purchase_factor: 5, price: 1450, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 3, par: 10, opening: 8, dailyUse: 0.35 },
  { sku: "HSK-005", name: "Garbage bags – large", kind: "consumable", sub: "Bags & liners", stock_unit: "roll", allow_decimal: false, purchase_unit: "pack (10 rolls)", purchase_factor: 10, price: 900, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 5, par: 20, opening: 16, dailyUse: 0.8 },
  { sku: "HSK-006", name: "Microfibre cloth", kind: "consumable", sub: "Cloths", stock_unit: "pc", allow_decimal: false, purchase_unit: "pack (10)", purchase_factor: 10, price: 650, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 10, par: 30, opening: 24, dailyUse: 0.5 },
  { sku: "HSK-007", name: "Toilet roll", kind: "consumable", sub: "Washroom", stock_unit: "roll", allow_decimal: false, purchase_unit: "pack (48)", purchase_factor: 48, price: 1150, supplier: "cleaning", dept: "housekeeping", loc: "hkstore", min: 24, par: 96, opening: 80, dailyUse: 3 },
];
