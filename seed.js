const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");

const dataDirectory=path.join(__dirname,"data");
const databasePath=process.env.EDHAM_DB_PATH?path.resolve(process.env.EDHAM_DB_PATH):path.join(dataDirectory,"edham.db");
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const db = new Database(databasePath);
db.pragma("foreign_keys = ON");

if(!process.argv.includes("--reset")&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get()){
 db.close();
 console.log("Existing database preserved. Use `npm run seed:reset` only to replace it with demo data.");
 process.exit(0);
}

for (const table of [
  "laboratory_result_reviews","laboratory_results","laboratory_samples","laboratory_order_items","laboratory_orders","laboratory_tests",
  "prescription_items","prescriptions","refunds","payments","sale_items","sales","stock_movements","purchase_order_items","purchase_orders",
  "product_batches","products","customers","patients","categories","suppliers","expenses","notifications","audit_logs",
  "role_permission_assignments","role_permissions","permissions","users","branches","business_settings"
]) db.prepare(`DROP TABLE IF EXISTS ${table}`).run();

db.exec(`
CREATE TABLE branches (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,address TEXT,active INTEGER DEFAULT 1);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL,active INTEGER DEFAULT 1,branch_id INTEGER,last_login TEXT,employee_number TEXT,phone TEXT,job_title TEXT,department TEXT,profile_photo TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE permissions (id INTEGER PRIMARY KEY AUTOINCREMENT,key TEXT UNIQUE NOT NULL,module TEXT NOT NULL,description TEXT);
CREATE TABLE role_permissions (role TEXT NOT NULL,permission_key TEXT NOT NULL,PRIMARY KEY(role,permission_key));
CREATE TABLE role_permission_assignments (role TEXT NOT NULL,permission_key TEXT NOT NULL,allowed INTEGER DEFAULT 1,PRIMARY KEY(role,permission_key));
CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,role TEXT,action TEXT NOT NULL,module TEXT,record_type TEXT,record_id INTEGER,changes TEXT,ip_address TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL,active INTEGER DEFAULT 1);
CREATE TABLE suppliers (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,contact_person TEXT,phone TEXT,email TEXT,address TEXT,balance REAL DEFAULT 0,active INTEGER DEFAULT 1);
CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,generic_name TEXT,brand TEXT,category_id INTEGER,manufacturer TEXT,sku TEXT UNIQUE,barcode TEXT UNIQUE,purchase_price REAL DEFAULT 0,selling_price REAL DEFAULT 0,unit TEXT DEFAULT 'Pack',reorder_level INTEGER DEFAULT 10,description TEXT,status TEXT DEFAULT 'Active',supplier_id INTEGER,branch_id INTEGER,manufacturing_date TEXT,storage_instructions TEXT,image_path TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE product_batches (id INTEGER PRIMARY KEY AUTOINCREMENT,product_id INTEGER NOT NULL,batch_number TEXT NOT NULL,quantity INTEGER NOT NULL DEFAULT 0,expiry_date TEXT,purchase_price REAL DEFAULT 0,location TEXT DEFAULT 'Main Store',active INTEGER DEFAULT 1);
CREATE TABLE stock_movements (id INTEGER PRIMARY KEY AUTOINCREMENT,product_id INTEGER NOT NULL,batch_id INTEGER,quantity INTEGER NOT NULL,type TEXT NOT NULL,reason TEXT,reference TEXT,user_id INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE purchase_orders (id INTEGER PRIMARY KEY AUTOINCREMENT,order_number TEXT UNIQUE NOT NULL,supplier_id INTEGER NOT NULL,status TEXT DEFAULT 'Draft',total REAL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE purchase_order_items (id INTEGER PRIMARY KEY AUTOINCREMENT,purchase_order_id INTEGER NOT NULL,product_id INTEGER NOT NULL,quantity INTEGER NOT NULL,cost REAL NOT NULL,received_quantity INTEGER DEFAULT 0,batch_number TEXT,expiry_date TEXT);
CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT,customer_number TEXT UNIQUE NOT NULL,name TEXT NOT NULL,phone TEXT,email TEXT,address TEXT,active INTEGER DEFAULT 1);
CREATE TABLE sales (id INTEGER PRIMARY KEY AUTOINCREMENT,sale_number TEXT UNIQUE NOT NULL,customer_id INTEGER,cashier_id INTEGER,total REAL NOT NULL,payment_method TEXT NOT NULL,status TEXT DEFAULT 'Completed',subtotal REAL DEFAULT 0,discount REAL DEFAULT 0,amount_paid REAL DEFAULT 0,change_due REAL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE sale_items (id INTEGER PRIMARY KEY AUTOINCREMENT,sale_id INTEGER NOT NULL,product_id INTEGER NOT NULL,batch_id INTEGER,quantity INTEGER NOT NULL,unit_price REAL NOT NULL,subtotal REAL NOT NULL);
CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT,sale_id INTEGER,payment_method TEXT NOT NULL,amount REAL NOT NULL,reference TEXT,status TEXT DEFAULT 'Completed',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE refunds (id INTEGER PRIMARY KEY AUTOINCREMENT,sale_id INTEGER,sale_item_id INTEGER,quantity INTEGER,amount REAL,reason TEXT,created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE patients (id INTEGER PRIMARY KEY AUTOINCREMENT,patient_number TEXT UNIQUE NOT NULL,name TEXT NOT NULL,date_of_birth TEXT,sex TEXT,phone TEXT,email TEXT,referring_clinician TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE prescriptions (id INTEGER PRIMARY KEY AUTOINCREMENT,prescription_number TEXT UNIQUE NOT NULL,patient_id INTEGER,prescribing_clinician TEXT,status TEXT DEFAULT 'Pending',prescription_file TEXT,verified_by INTEGER,dispensed_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE prescription_items (id INTEGER PRIMARY KEY AUTOINCREMENT,prescription_id INTEGER NOT NULL,medicine_name TEXT NOT NULL,dosage TEXT,frequency TEXT,duration TEXT,quantity INTEGER);
CREATE TABLE laboratory_tests (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,code TEXT UNIQUE NOT NULL,category TEXT,sample_type TEXT,description TEXT,turnaround_time TEXT,price REAL DEFAULT 0,reference_range TEXT,active INTEGER DEFAULT 1);
CREATE TABLE laboratory_orders (id INTEGER PRIMARY KEY AUTOINCREMENT,order_number TEXT UNIQUE NOT NULL,patient_id INTEGER NOT NULL,status TEXT DEFAULT 'Registered',technician_id INTEGER,sample_status TEXT DEFAULT 'Awaiting sample',collection_date TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE laboratory_order_items (id INTEGER PRIMARY KEY AUTOINCREMENT,order_id INTEGER NOT NULL,test_id INTEGER NOT NULL,status TEXT DEFAULT 'Pending');
CREATE TABLE laboratory_samples (id INTEGER PRIMARY KEY AUTOINCREMENT,order_id INTEGER NOT NULL,sample_type TEXT,sample_label TEXT,status TEXT DEFAULT 'Awaiting collection',collected_at TEXT);
CREATE TABLE laboratory_results (id INTEGER PRIMARY KEY AUTOINCREMENT,order_item_id INTEGER NOT NULL,result_value TEXT,unit TEXT,reference_range TEXT,comments TEXT,status TEXT DEFAULT 'Draft',entered_by INTEGER,submitted_at TEXT);
CREATE TABLE laboratory_result_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT,result_id INTEGER NOT NULL,reviewer_id INTEGER,status TEXT,notes TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE expenses (id INTEGER PRIMARY KEY AUTOINCREMENT,category TEXT NOT NULL,description TEXT,amount REAL NOT NULL,payment_method TEXT,receipt_path TEXT,created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,title TEXT NOT NULL,message TEXT,read INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE business_settings (key TEXT PRIMARY KEY,value TEXT);
CREATE INDEX idx_product_sku ON products(sku);
CREATE INDEX idx_product_barcode ON products(barcode);
CREATE INDEX idx_sales_created ON sales(created_at);
CREATE INDEX idx_orders_status ON laboratory_orders(status);
`);

const put = sql => db.prepare(sql);
const branch = put("INSERT INTO branches(name,address) VALUES (?,?)").run("Edham Chemist and Laboratory - Main Branch","Nairobi, Kenya");
const branchId = branch.lastInsertRowid;

const permissionKeys = [
 ["dashboard.view","Dashboard","View the assigned role dashboard"],
 ["users.view","Users","View staff accounts"],["users.create","Users","Create staff accounts"],["users.update","Users","Update staff accounts"],["users.deactivate","Users","Deactivate staff accounts"],["roles.view","Users","View role permissions"],["roles.assign","Users","Assign roles"],
 ["products.view","Inventory","View products"],["products.create","Inventory","Create products"],["products.update","Inventory","Update products"],["inventory.view","Inventory","View stock"],["inventory.receive","Inventory","Receive stock"],["inventory.adjust","Inventory","Adjust stock"],["inventory.transfer","Inventory","Transfer stock"],
 ["sales.view","Sales","View sales"],["sales.create","Sales","Create sales"],["sales.discount","Sales","Apply sale discounts"],["sales.refund","Sales","Refund sales"],["sales.payment.confirm","Sales","Confirm manually verified payments"],
 ["prescriptions.view","Prescriptions","View prescriptions"],["prescriptions.create","Prescriptions","Create prescriptions"],["prescriptions.verify","Prescriptions","Verify prescriptions"],["prescriptions.dispense","Prescriptions","Dispense prescriptions"],
 ["laboratory.tests.manage","Laboratory","Manage test catalogue"],["laboratory.orders.view","Laboratory","View laboratory orders"],["laboratory.orders.create","Laboratory","Create laboratory orders"],["laboratory.samples.update","Laboratory","Update samples"],["laboratory.results.enter","Laboratory","Enter results"],["laboratory.results.submit","Laboratory","Submit results"],["laboratory.results.verify","Laboratory","Verify results"],["laboratory.results.release","Laboratory","Release reports"],
 ["suppliers.view","Procurement","View suppliers"],["suppliers.manage","Procurement","Manage suppliers"],["purchases.manage","Procurement","Manage purchase orders"],
 ["customers.view","Customers","View customer records"],
 ["finance.view","Finance","View financial records"],["finance.expenses.manage","Finance","Manage expenses"],["reports.pharmacy","Reports","View pharmacy reports"],["reports.laboratory","Reports","View laboratory reports"],["reports.financial","Reports","View financial reports"],
 ["settings.manage","Administration","Manage settings"],["audit_logs.view","Administration","View audit logs"],["backups.manage","Administration","Manage backups"]
];
for (const [key,module,description] of permissionKeys) put("INSERT INTO permissions(key,module,description) VALUES (?,?,?)").run(key,module,description);

const matrix = {
 "Super Administrator": permissionKeys.map(p=>p[0]),
 "Pharmacy Administrator":["dashboard.view","products.view","products.create","products.update","inventory.view","inventory.receive","inventory.adjust","inventory.transfer","sales.view","sales.create","sales.discount","sales.refund","sales.payment.confirm","prescriptions.view","suppliers.view","suppliers.manage","purchases.manage","finance.view","reports.pharmacy","users.view","users.update"],
 "Pharmacist":["dashboard.view","products.view","inventory.view","sales.view","prescriptions.view","prescriptions.create","prescriptions.verify","prescriptions.dispense","customers.view","reports.pharmacy"],
 "Cashier":["dashboard.view","products.view","inventory.view","sales.view","sales.create","sales.refund","customers.view"],
 "Laboratory Technician":["dashboard.view","laboratory.orders.view","laboratory.orders.create","laboratory.samples.update","laboratory.results.enter","laboratory.results.submit"],
 "Laboratory Administrator":["dashboard.view","laboratory.tests.manage","laboratory.orders.view","laboratory.orders.create","laboratory.samples.update","laboratory.results.enter","laboratory.results.submit","laboratory.results.verify","laboratory.results.release","reports.laboratory","settings.manage","suppliers.view"],
 "Inventory / Stock Manager":["dashboard.view","products.view","products.create","products.update","inventory.view","inventory.receive","inventory.adjust","inventory.transfer","suppliers.view","purchases.manage","reports.pharmacy"],
 "Accountant":["dashboard.view","sales.view","sales.payment.confirm","suppliers.view","purchases.manage","finance.view","finance.expenses.manage","reports.pharmacy","reports.laboratory","reports.financial"]
};
for (const [role,keys] of Object.entries(matrix)) for (const key of keys) put("INSERT INTO role_permissions(role,permission_key) VALUES (?,?)").run(role,key);

const accounts = [
 ["Demo Super Administrator","superadmin@edham.demo","Super Administrator","Super@2026!"],
 ["Demo Pharmacy Administrator","pharmacyadmin@edham.demo","Pharmacy Administrator","Pharmacy@2026!"],
 ["Demo Pharmacist","pharmacist@edham.demo","Pharmacist","Pharmacist@2026!"],
 ["Demo Cashier","cashier@edham.demo","Cashier","Cashier@2026!"],
 ["Demo Laboratory Technician","labtech@edham.demo","Laboratory Technician","LabTech@2026!"],
 ["Demo Laboratory Administrator","labadmin@edham.demo","Laboratory Administrator","LabAdmin@2026!"],
 ["Demo Inventory Manager","inventory@edham.demo","Inventory / Stock Manager","Inventory@2026!"],
 ["Demo Accountant","accountant@edham.demo","Accountant","Accountant@2026!"]
];
for (const [name,email,role,password] of accounts) put("INSERT INTO users(name,email,password_hash,role,branch_id) VALUES (?,?,?,?,?)").run(name,email,bcrypt.hashSync(password,10),role,branchId);

for (const name of ["Analgesics","Antibiotics","Antimalarials","Medical Supplies"]) put("INSERT INTO categories(name) VALUES (?)").run(name);
const supplier = put("INSERT INTO suppliers(name,contact_person,phone,email,address,balance) VALUES (?,?,?,?,?,?)").run("Demo Healthcare Supplies","Amina Yusuf","+254700000001","supplies@demo.example","Nairobi, Kenya",12500);
for (const [name,generic,brand,cat,sku,cost,price,barcode,reorder] of [
 ["Paracetamol 500mg","Paracetamol","Edham Health",1,"MED-PARA500",40,60,"600100100001",30],
 ["Amoxicillin 250mg","Amoxicillin","Demo Pharma",2,"MED-AMOX250",90,130,"600100100002",20],
 ["Artemether-Lumefantrine","Artemether/Lumefantrine","MediChoice",3,"MED-AL",180,250,"600100100003",15],
 ["Elastic bandage","Cotton bandage","CareLab",4,"MED-BANDAGE",120,180,"600100100004",25]
]) {
 const product = put("INSERT INTO products(name,generic_name,brand,category_id,sku,purchase_price,selling_price,barcode,reorder_level,supplier_id,branch_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
  .run(name,generic,brand,cat,sku,cost,price,barcode,reorder,supplier.lastInsertRowid,branchId);
 const quantity = name.includes("Bandage") ? 24 : 80;
 put("INSERT INTO product_batches(product_id,batch_number,quantity,expiry_date,purchase_price) VALUES (?,?,?,?,?)").run(product.lastInsertRowid,"DEMO-"+sku,quantity,name.includes("Amoxicillin")?"2026-12-31":"2027-06-30",cost);
}

const customer = put("INSERT INTO customers(customer_number,name,phone,email,address) VALUES (?,?,?,?,?)").run("CUS-DEMO-001","Demo Customer","+254700000101","customer@demo.example","Fictional address");
const patient = put("INSERT INTO patients(patient_number,name,date_of_birth,sex,phone,email,referring_clinician) VALUES (?,?,?,?,?,?,?)").run("PAT-DEMO-001","Demo Patient","1990-01-01","Not specified","+254700000201","patient@demo.example","Demo Clinician");
for (const [name,code,category,sample,description,turnaround,price,range] of [
 ["Complete Blood Count","LAB-CBC","Haematology","EDTA blood","Automated cell count","24 hours",850,"WBC 4.0-11.0 x10^9/L"],
 ["Random Blood Sugar","LAB-RBS","Clinical chemistry","Blood","Collect on demand","2 hours",500,"3.9-7.8 mmol/L"],
 ["Malaria Rapid Test","LAB-MRDT","Parasitology","Whole blood","Finger-prick or venous blood","30 minutes",300,"Negative"],
 ["Urinalysis","LAB-UA","Urinalysis","Urine","Early morning sample preferred","2 hours",400,"Negative"]
]) put("INSERT INTO laboratory_tests(name,code,category,sample_type,description,turnaround_time,price,reference_range) VALUES (?,?,?,?,?,?,?,?)").run(name,code,category,sample,description,turnaround,price,range);

const techId = db.prepare("SELECT id FROM users WHERE role='Laboratory Technician'").get().id;
const labOrder = put("INSERT INTO laboratory_orders(order_number,patient_id,status,technician_id,sample_status,collection_date) VALUES (?,?,?,?,?,?)").run("LAB-DEMO-001",patient.lastInsertRowid,"In progress",techId,"Sample collected",new Date().toISOString());
for (const testId of [1,3]) put("INSERT INTO laboratory_order_items(order_id,test_id,status) VALUES (?,?,?)").run(labOrder.lastInsertRowid,testId,testId===1?"Submitted":"Pending");
put("INSERT INTO laboratory_samples(order_id,sample_type,sample_label,status,collected_at) VALUES (?,?,?,?,?)").run(labOrder.lastInsertRowid,"Blood","LAB-DEMO-001-S1","Collected",new Date().toISOString());
put("INSERT INTO laboratory_results(order_item_id,result_value,unit,reference_range,status,entered_by) VALUES (?,?,?,?,?,?)").run(1,"8.2","x10^9/L","WBC 4.0-11.0 x10^9/L","Submitted",techId);

const cashierId = db.prepare("SELECT id FROM users WHERE role='Cashier'").get().id;
const sale = put("INSERT INTO sales(sale_number,customer_id,cashier_id,total,payment_method,status) VALUES (?,?,?,?,?,?)").run("SALE-DEMO-001",customer.lastInsertRowid,cashierId,60,"Cash","Completed");
const paracetamol = db.prepare("SELECT id FROM products WHERE sku='MED-PARA500'").get().id;
const batch = db.prepare("SELECT id FROM product_batches WHERE product_id=?").get(paracetamol).id;
put("INSERT INTO sale_items(sale_id,product_id,batch_id,quantity,unit_price,subtotal) VALUES (?,?,?,?,?,?)").run(sale.lastInsertRowid,paracetamol,batch,1,60,60);
put("INSERT INTO payments(sale_id,payment_method,amount,status) VALUES (?,?,?,?)").run(sale.lastInsertRowid,"Cash",60,"Completed");
put("INSERT INTO expenses(category,description,amount,payment_method,created_by) VALUES (?,?,?,?,?)").run("Utilities","Demonstration electricity expense",2400,"Cash",db.prepare("SELECT id FROM users WHERE role='Accountant'").get().id);
put("INSERT INTO notifications(user_id,title,message) VALUES (?,?,?)").run(branchId,"Demonstration environment","This system contains fictional demonstration data.");
for (const [key,value] of [["business_name","Edham Chemist and Laboratory"],["currency","KES"],["timezone","Africa/Nairobi"],["demo_mode","true"]]) put("INSERT INTO business_settings(key,value) VALUES (?,?)").run(key,value);
db.close();
console.log("Repeatable Edham RBAC seed created successfully.");
