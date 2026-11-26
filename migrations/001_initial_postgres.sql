CREATE TABLE IF NOT EXISTS branches (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  active INTEGER DEFAULT 1,
  branch_id INTEGER,
  last_login TEXT,
  employee_number TEXT,
  phone TEXT,
  job_title TEXT,
  department TEXT,
  profile_photo TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  "key" TEXT UNIQUE NOT NULL,
  module TEXT NOT NULL,
  description TEXT
);
CREATE TABLE IF NOT EXISTS role_permissions (
  role TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  PRIMARY KEY (role, permission_key)
);
CREATE TABLE IF NOT EXISTS role_permission_assignments (
  role TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  allowed INTEGER DEFAULT 1,
  PRIMARY KEY (role, permission_key)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  role TEXT,
  action TEXT NOT NULL,
  module TEXT,
  record_type TEXT,
  record_id INTEGER,
  changes TEXT,
  ip_address TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  balance DOUBLE PRECISION DEFAULT 0,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  generic_name TEXT,
  brand TEXT,
  category_id INTEGER,
  manufacturer TEXT,
  sku TEXT UNIQUE,
  barcode TEXT UNIQUE,
  purchase_price DOUBLE PRECISION DEFAULT 0,
  selling_price DOUBLE PRECISION DEFAULT 0,
  unit TEXT DEFAULT 'Pack',
  reorder_level INTEGER DEFAULT 10,
  description TEXT,
  status TEXT DEFAULT 'Active',
  supplier_id INTEGER,
  branch_id INTEGER,
  manufacturing_date TEXT,
  storage_instructions TEXT,
  image_path TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS product_batches (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL,
  batch_number TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  expiry_date TEXT,
  purchase_price DOUBLE PRECISION DEFAULT 0,
  location TEXT DEFAULT 'Main Store',
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL,
  batch_id INTEGER,
  quantity INTEGER NOT NULL,
  type TEXT NOT NULL,
  reason TEXT,
  reference TEXT,
  user_id INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  supplier_id INTEGER NOT NULL,
  status TEXT DEFAULT 'Draft',
  total DOUBLE PRECISION DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS purchase_order_items (
  id SERIAL PRIMARY KEY,
  purchase_order_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  cost DOUBLE PRECISION NOT NULL,
  received_quantity INTEGER DEFAULT 0,
  batch_number TEXT,
  expiry_date TEXT
);
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  customer_number TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  address TEXT,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  sale_number TEXT UNIQUE NOT NULL,
  customer_id INTEGER,
  cashier_id INTEGER,
  total DOUBLE PRECISION NOT NULL,
  payment_method TEXT NOT NULL,
  status TEXT DEFAULT 'Completed',
  subtotal DOUBLE PRECISION DEFAULT 0,
  discount DOUBLE PRECISION DEFAULT 0,
  amount_paid DOUBLE PRECISION DEFAULT 0,
  change_due DOUBLE PRECISION DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sale_items (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  batch_id INTEGER,
  quantity INTEGER NOT NULL,
  unit_price DOUBLE PRECISION NOT NULL,
  subtotal DOUBLE PRECISION NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER,
  payment_method TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  reference TEXT,
  status TEXT DEFAULT 'Completed',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS refunds (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER,
  sale_item_id INTEGER,
  quantity INTEGER,
  amount DOUBLE PRECISION,
  reason TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS patients (
  id SERIAL PRIMARY KEY,
  patient_number TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  date_of_birth TEXT,
  sex TEXT,
  phone TEXT,
  email TEXT,
  referring_clinician TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS prescriptions (
  id SERIAL PRIMARY KEY,
  prescription_number TEXT UNIQUE NOT NULL,
  patient_id INTEGER,
  prescribing_clinician TEXT,
  status TEXT DEFAULT 'Pending',
  prescription_file TEXT,
  verified_by INTEGER,
  dispensed_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS prescription_items (
  id SERIAL PRIMARY KEY,
  prescription_id INTEGER NOT NULL,
  medicine_name TEXT NOT NULL,
  dosage TEXT,
  frequency TEXT,
  duration TEXT,
  quantity INTEGER
);
CREATE TABLE IF NOT EXISTS laboratory_tests (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  category TEXT,
  sample_type TEXT,
  description TEXT,
  turnaround_time TEXT,
  price DOUBLE PRECISION DEFAULT 0,
  reference_range TEXT,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS laboratory_orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  patient_id INTEGER NOT NULL,
  status TEXT DEFAULT 'Registered',
  technician_id INTEGER,
  sample_status TEXT DEFAULT 'Awaiting sample',
  collection_date TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS laboratory_order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  test_id INTEGER NOT NULL,
  status TEXT DEFAULT 'Pending'
);
CREATE TABLE IF NOT EXISTS laboratory_samples (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  sample_type TEXT,
  sample_label TEXT,
  status TEXT DEFAULT 'Awaiting collection',
  collected_at TEXT
);
CREATE TABLE IF NOT EXISTS laboratory_results (
  id SERIAL PRIMARY KEY,
  order_item_id INTEGER NOT NULL,
  result_value TEXT,
  unit TEXT,
  reference_range TEXT,
  comments TEXT,
  status TEXT DEFAULT 'Draft',
  entered_by INTEGER,
  submitted_at TEXT
);
CREATE TABLE IF NOT EXISTS laboratory_result_reviews (
  id SERIAL PRIMARY KEY,
  result_id INTEGER NOT NULL,
  reviewer_id INTEGER,
  status TEXT,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  description TEXT,
  amount DOUBLE PRECISION NOT NULL,
  payment_method TEXT,
  receipt_path TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  title TEXT NOT NULL,
  message TEXT,
  read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS business_settings (
  "key" TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS contact_inquiries (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT DEFAULT 'New',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS app_sessions (
  sid TEXT PRIMARY KEY,
  sess JSONB NOT NULL,
  expire TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_inquiries(created_at);
CREATE INDEX IF NOT EXISTS idx_batch_expiry ON product_batches(expiry_date);
CREATE INDEX IF NOT EXISTS idx_product_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_lab_order_technician ON laboratory_orders(technician_id);
CREATE INDEX IF NOT EXISTS idx_sales_cashier ON sales(cashier_id);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON laboratory_orders(status);
CREATE INDEX IF NOT EXISTS idx_sessions_expire ON app_sessions(expire);
