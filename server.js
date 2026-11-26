const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { Readable } = require("node:stream");
const multer = require("multer");
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { DatabaseAdapter } = require("./lib/database");
const PostgresSessionStore = require("./lib/postgres-session-store");
const { permissionKeys, matrix } = require("./lib/permission-data");
const demoAccounts = require("./lib/demo-accounts");
const { put: putBlob, get: getBlob, del: deleteBlob } = require("@vercel/blob");

const app = express();
const port = process.env.PORT || 3000;
const uploadDirectory=path.join(__dirname,"private","uploads");
const backupDirectory=path.join(__dirname,"private","backups");
const db = new DatabaseAdapter();
const sqlite = db.sqlite;
if (sqlite) {
 fs.mkdirSync(uploadDirectory, { recursive: true });
 fs.mkdirSync(backupDirectory, { recursive: true });
}
const ROLE_NAMES=["Super Administrator","Pharmacy Administrator","Pharmacist","Cashier","Laboratory Technician","Laboratory Administrator","Inventory / Stock Manager","Accountant"];

function ensureColumn(table,column,definition){
 const columns=sqlite.prepare(`PRAGMA table_info(${table})`).all();
 if(columns.length && !columns.some(c=>c.name===column))sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
if (sqlite) {
 for(const [table,column,definition] of [
  ["products","image_path","TEXT"],["products","manufacturing_date","TEXT"],["products","storage_instructions","TEXT"],
  ["users","employee_number","TEXT"],["users","phone","TEXT"],["users","job_title","TEXT"],["users","department","TEXT"],["users","profile_photo","TEXT"],
  ["sales","subtotal","REAL DEFAULT 0"],["sales","discount","REAL DEFAULT 0"],["sales","amount_paid","REAL DEFAULT 0"],["sales","change_due","REAL DEFAULT 0"],
  ["payments","reference","TEXT"]
 ])ensureColumn(table,column,definition);
 sqlite.exec(`CREATE TABLE IF NOT EXISTS contact_inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT NOT NULL,message TEXT NOT NULL,status TEXT DEFAULT 'New',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_inquiries(created_at);
CREATE INDEX IF NOT EXISTS idx_batch_expiry ON product_batches(expiry_date);
CREATE INDEX IF NOT EXISTS idx_product_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_lab_order_technician ON laboratory_orders(technician_id);
CREATE INDEX IF NOT EXISTS idx_sales_cashier ON sales(cashier_id);`);
 if(!sqlite.prepare("SELECT 1 FROM permissions WHERE key='sales.discount'").get()){
  sqlite.prepare("INSERT INTO permissions(key,module,description) VALUES (?,?,?)").run("sales.discount","Sales","Apply sale discounts");
  for(const role of ["Super Administrator","Pharmacy Administrator"])sqlite.prepare("INSERT OR IGNORE INTO role_permissions(role,permission_key) VALUES (?,?)").run(role,"sales.discount");
 }
 if(!sqlite.prepare("SELECT 1 FROM permissions WHERE key='sales.payment.confirm'").get()){
  sqlite.prepare("INSERT INTO permissions(key,module,description) VALUES (?,?,?)").run("sales.payment.confirm","Sales","Confirm manually verified payments");
  for(const role of ["Super Administrator","Pharmacy Administrator","Accountant"])sqlite.prepare("INSERT OR IGNORE INTO role_permissions(role,permission_key) VALUES (?,?)").run(role,"sales.payment.confirm");
 }
 if(!sqlite.prepare("SELECT 1 FROM permissions WHERE key='laboratory.tests.manage'").get()){
  sqlite.prepare("INSERT INTO permissions(key,module,description) VALUES (?,?,?)").run("laboratory.tests.manage","Laboratory","Manage test catalogue");
  for(const role of ["Super Administrator","Laboratory Administrator"])sqlite.prepare("INSERT OR IGNORE INTO role_permissions(role,permission_key) VALUES (?,?)").run(role,"laboratory.tests.manage");
 }
}
const databaseReady = db.isPostgres ? (async()=>{
 const permissionRows=[permissionKeys.map(row=>row[0]),permissionKeys.map(row=>row[1]),permissionKeys.map(row=>row[2])];
 const roleRows=Object.entries(matrix).flatMap(([role,keys])=>keys.map(key=>[role,key]));
 const roleValues=[roleRows.map(row=>row[0]),roleRows.map(row=>row[1])];
 const seedDefaults=db.transaction(async()=>{
  await db.prepare('INSERT INTO permissions("key",module,description) SELECT * FROM unnest(?::text[],?::text[],?::text[]) ON CONFLICT("key") DO NOTHING').run(...permissionRows);
  await db.prepare("INSERT INTO role_permissions(role,permission_key) SELECT * FROM unnest(?::text[],?::text[]) ON CONFLICT DO NOTHING").run(...roleValues);
 });
 await seedDefaults();
})() : Promise.resolve();

const storage=db.isPostgres?multer.memoryStorage():multer.diskStorage({
 destination:(req,file,cb)=>cb(null,uploadDirectory),
 filename:(req,file,cb)=>cb(null,crypto.randomBytes(18).toString("hex")+({ "image/jpeg":".jpg","image/png":".png","image/webp":".webp"}[file.mimetype]||""))
});
const imageUpload=multer({storage,limits:{fileSize:2*1024*1024,files:1},fileFilter:(req,file,cb)=>{
 if(!["image/jpeg","image/png","image/webp"].includes(file.mimetype))return cb(new Error("Only JPG, PNG, and WebP images are allowed"));
 cb(null,true);
}});

app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'","https://fonts.googleapis.com"],fontSrc:["'self'","https://fonts.gstatic.com"],imgSrc:["'self'","data:","blob:"],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"]}}}));
app.use(express.json({ limit:"2mb" }));
app.use((req,res,next)=>databaseReady.then(()=>next(),next));
if(process.env.NODE_ENV==="production"&&!process.env.SESSION_SECRET)throw new Error("SESSION_SECRET is required in production");
if(process.env.NODE_ENV==="production")app.set("trust proxy",1);
app.use(session({
 secret:process.env.SESSION_SECRET || "change-this-local-demo-secret",
 resave:false,
 saveUninitialized:false,
 store:db.isPostgres?new PostgresSessionStore(db):undefined,
 cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:8*60*60*1000}
}));
app.use(express.static(path.join(__dirname,"public")));

async function effectivePermissions(role){
 const rows=(await db.prepare("SELECT permission_key FROM role_permissions WHERE role=?").all(role));
 const allowed=new Set(rows.map(r=>r.permission_key));
 for(const r of (await db.prepare("SELECT permission_key,allowed FROM role_permission_assignments WHERE role=?").all(role))){
  if(r.allowed) allowed.add(r.permission_key); else allowed.delete(r.permission_key);
 }
 return [...allowed];
}
async function audit(req,action,recordType,recordId,changes="",moduleName=""){
 (await db.prepare("INSERT INTO audit_logs(user_id,role,action,module,record_type,record_id,changes,ip_address) VALUES (?,?,?,?,?,?,?,?)")
  .run(req.session.user?.id || null,req.session.user?.role || null,action,moduleName||recordType,recordType,recordId,changes,req.ip));
}
async function requireAuth(req,res,next){
 if(!req.session.user)return res.status(401).json({error:"Authentication required"});
 const user=(await db.prepare("SELECT * FROM users WHERE id=?").get(req.session.user.id));
 if(!user || !user.active){req.session.destroy(()=>{});return res.status(401).json({error:"Account is disabled"});}
 req.session.user={...req.session.user,role:user.role,name:user.name,branch_id:user.branch_id,permissions:await effectivePermissions(user.role)};
 next();
}
function requirePermission(permission){
 return async(req,res,next)=>{
  if(!req.session.user.permissions.includes(permission)){
   await audit(req,"Permission Denied","api",0,JSON.stringify({permission,path:req.originalUrl}),"Security");
   return res.status(403).json({error:"Permission denied"});
  }
  next();
 };
}
function paginate(req){ const page=Math.max(1,Number(req.query.page)||1); const limit=Math.min(100,Math.max(10,Number(req.query.limit)||20)); return {page,limit,offset:(page-1)*limit};}

app.get("/api/health",async(_,res) =>{
 try{
  await db.prepare("SELECT 1 AS ok").get();
  res.json({ok:true,database:db.isPostgres?"neon":"sqlite"});
 }catch(error){
  console.error(`Database health check failed: ${error.message}`);
  res.status(503).json({ok:false});
 }
});
app.get("/api/public/site",async(_,res) =>{
 const settings=Object.fromEntries((await db.prepare("SELECT key,value FROM business_settings WHERE key IN ('business_name','phone','email','address','services_pharmacy','services_laboratory','about_text')").all()).map(r=>[r.key,r.value]));
 const tests=(await db.prepare("SELECT name,category,description,price FROM laboratory_tests WHERE active=1 ORDER BY category,name").all());
 res.json({settings,tests});
});
app.get("/api/public/demo-access",(_,res) =>{
 const enabled=!db.isPostgres||process.env.DEMO_MODE==="true";
 res.json({enabled,accounts:enabled?demoAccounts.map(([name,email,role,password])=>({name,email,role,password})):[]});
});
const inquiryHits=new Map();
app.post("/api/public/contact",async(req,res) =>{
 const now=Date.now(),ip=req.ip,entry=inquiryHits.get(ip)||{count:0,started:now};
 if(now-entry.started>60*60*1000){entry.count=0;entry.started=now}
 if(entry.count>=5)return res.status(429).json({error:"Please try again later"});
 const {name,email,message}=req.body||{};
 if(typeof name!=="string"||name.trim().length<2||name.length>100||typeof email!=="string"||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof message!=="string"||message.trim().length<10||message.length>2000)
  return res.status(400).json({error:"Please provide a valid name, email and message"});
 inquiryHits.set(ip,{...entry,count:entry.count+1});
 (await db.prepare("INSERT INTO contact_inquiries(name,email,message) VALUES (?,?,?)").run(name.trim(),email.trim().slice(0,200),message.trim()));
 res.status(201).json({ok:true});
});
app.get("/api/settings/public",requireAuth,requirePermission("settings.manage"),async(req,res) =>{
 if(req.session.user.role!=="Super Administrator")return res.status(403).json({error:"Only Super Administrators may manage public business content"});
 res.json(Object.fromEntries((await db.prepare("SELECT key,value FROM business_settings").all()).map(row=>[row.key,row.value])));
});
app.put("/api/settings/public",requireAuth,requirePermission("settings.manage"),async(req,res) =>{
 if(req.session.user.role!=="Super Administrator")return res.status(403).json({error:"Only Super Administrators may manage public business content"});
 const allowed=["business_name","phone","email","address","services_pharmacy","services_laboratory","about_text"];
 const update=db.transaction(async()=>{for(const key of allowed)if(typeof req.body[key]==="string")(await db.prepare("INSERT INTO business_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key,req.body[key].slice(0,2000)))});
 await update();await audit(req,"Update","business_settings",null,JSON.stringify(Object.keys(req.body)),"Settings");res.json({ok:true});
});
app.get("/api/contact-inquiries",requireAuth,requirePermission("settings.manage"),async(req,res) =>res.json((await db.prepare("SELECT id,name,email,message,status,created_at FROM contact_inquiries ORDER BY id DESC LIMIT 200").all())));
app.get("/api/backups",requireAuth,requirePermission("backups.manage"),async(req,res) =>{
 if(db.isPostgres)return res.status(501).json({error:"Use Neon point-in-time restore for production database recovery"});
 const root=backupDirectory;
 res.json(fs.readdirSync(root).filter(name=>/^edham-\d{8}-\d{6}\.db$/.test(name)).map(name=>({name,size:fs.statSync(path.join(root,name)).size,created:fs.statSync(path.join(root,name)).mtime.toISOString()})));
});
app.post("/api/backups",requireAuth,requirePermission("backups.manage"),async(req,res)=>{
 if(db.isPostgres)return res.status(501).json({error:"Use Neon point-in-time restore for production database recovery"});
 const now=new Date(),stamp=now.toISOString().replace(/[-:TZ.]/g,"").slice(0,14),file=`edham-${stamp}.db`,target=path.join(backupDirectory,file);
 try{await db.sqlite.backup(target);await audit(req,"Database Backup","backup",null,file,"Administration");res.status(201).json({name:file,size:fs.statSync(target).size})}
 catch(e){console.error(e);res.status(500).json({error:"Database backup failed"})}
});
app.get("/api/backups/:name/download",requireAuth,requirePermission("backups.manage"),async(req,res) =>{
 if(db.isPostgres)return res.status(501).json({error:"Use Neon point-in-time restore for production database recovery"});
 const name=path.basename(req.params.name);
 if(!/^edham-\d{8}-\d{6}\.db$/.test(name))return res.sendStatus(404);
 const target=path.join(backupDirectory,name);
 if(!fs.existsSync(target))return res.sendStatus(404);
 res.download(target);
});
app.get("/api/global-search",requireAuth,async(req,res) =>{
 const q=String(req.query.q||"").trim().slice(0,100);if(q.length<2)return res.json([]);
 const like=`%${q}%`,items=[];
 if(req.session.user.permissions.includes("products.view"))items.push(...(await db.prepare("SELECT id,name label,sku detail,'Product' type,'Inventory' page FROM products WHERE name LIKE ? OR generic_name LIKE ? OR brand LIKE ? OR sku LIKE ? OR barcode LIKE ? LIMIT 6").all(like,like,like,like,like)));
 if(req.session.user.permissions.includes("sales.view"))items.push(...(await db.prepare("SELECT id,sale_number label,payment_method detail,'Sale' type,'Point of Sale' page FROM sales WHERE sale_number LIKE ? "+(req.session.user.role==="Cashier"?"AND cashier_id=?":"")+" LIMIT 5").all(...(req.session.user.role==="Cashier"?[like,req.session.user.id]:[like]))));
 if(req.session.user.permissions.includes("suppliers.view"))items.push(...(await db.prepare("SELECT id,name label,phone detail,'Supplier' type,'Procurement' page FROM suppliers WHERE name LIKE ? OR phone LIKE ? LIMIT 5").all(like,like)));
 if(req.session.user.permissions.some(p=>p==="prescriptions.view"||p==="laboratory.orders.view"))items.push(...(await db.prepare("SELECT id,name label,patient_number detail,'Patient' type,'Laboratory' page FROM patients WHERE name LIKE ? OR patient_number LIKE ? LIMIT 5").all(like,like)));
 if(req.session.user.permissions.includes("laboratory.orders.view")){
  const rows=req.session.user.role==="Laboratory Technician"
   ?(await db.prepare("SELECT id,order_number label,status detail,'Lab order' type,'Laboratory' page FROM laboratory_orders WHERE technician_id=? AND order_number LIKE ? LIMIT 5").all(req.session.user.id,like))
   :(await db.prepare("SELECT id,order_number label,status detail,'Lab order' type,'Laboratory' page FROM laboratory_orders WHERE order_number LIKE ? LIMIT 5").all(like));
  items.push(...rows);
 }
 res.json(items.slice(0,20));
});
const loginFailures=new Map();
app.post("/api/auth/login",async(req,res) =>{
 const now=Date.now(),key=req.ip;let record=loginFailures.get(key)||{count:0,since:now};
 if(now-record.since>15*60*1000){record={count:0,since:now};loginFailures.set(key,record)}
 if(record.count>=12)return res.status(429).json({error:"Too many failed sign-in attempts. Try again later."});
 const {email,password}=req.body||{};
 const normalizedEmail=typeof email==="string"?email.trim().toLowerCase(): "";
 const user=(await db.prepare("SELECT * FROM users WHERE lower(email)=? AND active=1").get(normalizedEmail));
 if(!user || !bcrypt.compareSync(password||"",user.password_hash)){loginFailures.set(key,{...record,count:record.count+1});await audit(req,"Failed Login","users",null,JSON.stringify({email:normalizedEmail.slice(0,100)}),"Security");return res.status(401).json({error:"Invalid email or password"})}
 loginFailures.delete(key);
 const permissions=await effectivePermissions(user.role);
 req.session.user={id:user.id,name:user.name,email:user.email,role:user.role,branch_id:user.branch_id,permissions};
 (await db.prepare("UPDATE users SET last_login=CURRENT_TIMESTAMP WHERE id=?").run(user.id));
 await audit(req,"Login","users",user.id,"Signed in");
 res.json({user:req.session.user,permissions});
});
app.post("/api/auth/logout",requireAuth,async(req,res) =>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/auth/me",requireAuth,async(req,res) =>res.json({user:req.session.user,permissions:req.session.user.permissions}));

app.get("/api/dashboard",requireAuth,requirePermission("dashboard.view"),async(req,res) =>{
 let range;try{range=dateRange(req)}catch(e){return res.status(400).json({error:e.message})}
 const {start,end}=range,own=req.session.user.role==="Cashier";
 const cashierSql=own?" AND cashier_id=?":"",salesParams=own?[start,end,req.session.user.id]:[start,end];
 const stock=(await db.prepare("SELECT COUNT(*) n FROM products p WHERE p.status='Active'").get()).n;
 const low=(await db.prepare("SELECT COUNT(*) n FROM (SELECT p.id FROM products p LEFT JOIN product_batches b ON b.product_id=p.id GROUP BY p.id HAVING COALESCE(SUM(CASE WHEN b.expiry_date IS NULL OR b.expiry_date>=date('now') THEN b.quantity ELSE 0 END),0)<=p.reorder_level)").get()).n;
 const expired=(await db.prepare("SELECT COUNT(*) n FROM product_batches WHERE expiry_date < date('now')").get()).n;
 const expiring=(await db.prepare("SELECT COUNT(*) n FROM product_batches WHERE expiry_date >= date('now') AND expiry_date <= date('now','+30 day')").get()).n;
 const sales=(await db.prepare(`SELECT COALESCE(SUM(total),0) total,COUNT(*) count FROM sales WHERE status='Completed' AND date(created_at) BETWEEN ? AND ?${cashierSql}`).get(...salesParams));
 const labPending=(await db.prepare("SELECT COUNT(*) n FROM laboratory_orders WHERE status NOT IN ('Released','Cancelled')").get()).n;
 const labComplete=(await db.prepare("SELECT COUNT(*) n FROM laboratory_orders WHERE status='Released'").get()).n;
 const canFinance=req.session.user.permissions.includes("finance.view"),canPurchases=req.session.user.permissions.includes("purchases.manage"),canLab=req.session.user.permissions.includes("laboratory.orders.view");
 res.json({
  metrics:{todaySales:sales.total,transactions:sales.count,monthlyRevenue:canFinance?(await db.prepare("SELECT COALESCE(SUM(total),0) n FROM sales WHERE created_at >= date('now','start of month')").get()).n:null,inventory:stock,lowStock:low,expired,expiring,pendingPurchases:canPurchases?(await db.prepare("SELECT COUNT(*) n FROM purchase_orders WHERE status!='Received'").get()).n:null,outstandingSupplier:canFinance?(await db.prepare("SELECT COALESCE(SUM(balance),0) n FROM suppliers").get()).n:null,customers:(await db.prepare("SELECT COUNT(*) n FROM customers").get()).n,pendingLab:canLab?labPending:null,completedLab:canLab?labComplete:null,pendingPrescriptions:req.session.user.permissions.includes("prescriptions.view")?(await db.prepare("SELECT COUNT(*) n FROM prescriptions WHERE status!='Dispensed'").get()).n:null},
  period:range,
  salesTrend:(await db.prepare(`SELECT substr(created_at,1,10) date,COALESCE(SUM(total),0) total FROM sales WHERE status='Completed' AND date(created_at) BETWEEN ? AND ?${cashierSql} GROUP BY 1 ORDER BY 1`).all(...salesParams)),
  lowStockItems:(await db.prepare("SELECT p.name,p.reorder_level,COALESCE(SUM(b.quantity),0) quantity FROM products p JOIN product_batches b ON b.product_id=p.id GROUP BY p.id HAVING SUM(b.quantity)<=p.reorder_level LIMIT 5").all()),
  recentSales:(await db.prepare(`SELECT sale_number,total,payment_method,status,created_at FROM sales ${own?"WHERE cashier_id=?":"WHERE 1=1"} ORDER BY id DESC LIMIT 5`).all(...(own?[req.session.user.id]:[]))),
  labSummary:canLab?(await db.prepare("SELECT status,COUNT(*) count FROM laboratory_orders GROUP BY status").all()):[]
 });
});

app.get("/api/products",requireAuth,requirePermission("products.view"),async(req,res) =>{
 const p=paginate(req); const q=`%${req.query.q||""}%`;
 const rows=(await db.prepare(`SELECT p.*,c.name category_name,s.name supplier_name,COALESCE(SUM(b.quantity),0) quantity,
  COALESCE(SUM(CASE WHEN b.active=1 AND (b.expiry_date IS NULL OR b.expiry_date>=date('now')) THEN b.quantity ELSE 0 END),0) available_quantity,
  COALESCE(SUM(CASE WHEN b.expiry_date<date('now') THEN b.quantity ELSE 0 END),0) expired_quantity,
  COALESCE(MIN(CASE WHEN b.expiry_date>=date('now') THEN b.expiry_date END),'') earliest_expiry FROM products p LEFT JOIN categories c ON c.id=p.category_id
  LEFT JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN product_batches b ON b.product_id=p.id
  WHERE p.status!='Deleted' AND (p.name LIKE ? OR p.generic_name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?) GROUP BY p.id,c.name,s.name LIMIT ? OFFSET ?`).all(q,q,q,q,p.limit,p.offset));
 if(!req.session.user.permissions.includes("finance.view")&&!req.session.user.permissions.includes("inventory.receive"))for(const row of rows)delete row.purchase_price;
 if(!req.session.user.permissions.includes("suppliers.view"))for(const row of rows)delete row.supplier_name;
 res.json({rows,total:(await db.prepare("SELECT COUNT(*) n FROM products").get()).n,page:p.page});
});
app.post("/api/products",requireAuth,requirePermission("products.create"),async(req,res) =>{
 const b=req.body;
 const openingQuantity=Number(b.opening_quantity||0);
 const batchNumber=String(b.initial_batch_number||"").trim();
 const expiryDate=String(b.initial_expiry_date||"");
 if(!Number.isInteger(openingQuantity)||openingQuantity<0)return res.status(400).json({error:"Opening stock must be a non-negative whole number"});
 if(openingQuantity>0){
  if(!req.session.user.permissions.includes("inventory.receive"))return res.status(403).json({error:"You do not have permission to receive opening stock"});
  if(!batchNumber||!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)||expiryDate<new Date().toISOString().slice(0,10))return res.status(400).json({error:"Opening stock requires a batch number and a valid future expiry date"});
 }
 const createProduct=db.transaction(async()=>{
  const r=(await db.prepare(`INSERT INTO products(name,generic_name,brand,category_id,manufacturer,sku,barcode,purchase_price,selling_price,unit,reorder_level,description,status,supplier_id,branch_id,manufacturing_date,storage_instructions)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(b.name,b.generic_name||"",b.brand||"",b.category_id||null,b.manufacturer||"",b.sku,b.barcode||null,b.purchase_price||0,b.selling_price||0,b.unit||"Pack",b.reorder_level||10,b.description||"",b.status||"Active",b.supplier_id||null,b.manufacturing_date||null,b.storage_instructions||""));
  if(openingQuantity>0){
   const batch=(await db.prepare("INSERT INTO product_batches(product_id,batch_number,quantity,expiry_date,purchase_price,location) VALUES (?,?,?,?,?,?)")
    .run(r.lastInsertRowid,batchNumber,openingQuantity,expiryDate,b.purchase_price||0,"Main Store"));
   (await db.prepare("INSERT INTO stock_movements(product_id,batch_id,quantity,type,reason,user_id) VALUES (?,?,?,?,?,?)")
    .run(r.lastInsertRowid,batch.lastInsertRowid,openingQuantity,"Received","Opening stock",req.session.user.id));
  }
  return r.lastInsertRowid;
 });
 try{
  const id=await createProduct();
  await audit(req,"Create","products",id,JSON.stringify(b));
  res.status(201).json({id});
 }catch(e){return res.status(400).json({error:e.message})}
});
app.put("/api/products/:id",requireAuth,requirePermission("products.update"),async(req,res) =>{
 const b=req.body;
 (await db.prepare(`UPDATE products SET name=?,generic_name=?,brand=?,category_id=?,manufacturer=?,sku=?,barcode=?,purchase_price=?,selling_price=?,unit=?,reorder_level=?,description=?,status=?,supplier_id=?,manufacturing_date=?,storage_instructions=? WHERE id=?`)
 .run(b.name,b.generic_name||"",b.brand||"",b.category_id||null,b.manufacturer||"",b.sku,b.barcode||null,b.purchase_price||0,b.selling_price||0,b.unit||"Pack",b.reorder_level||10,b.description||"",b.status||"Active",b.supplier_id||null,b.manufacturing_date||null,b.storage_instructions||"",req.params.id));
 await audit(req,"Update","products",req.params.id,JSON.stringify(b)); res.json({ok:true});
});
function verifyImage(file){
 const buffer=file.buffer||fs.readFileSync(file.path);
 const valid=file.mimetype==="image/jpeg"?buffer[0]===0xff&&buffer[1]===0xd8&&buffer[2]===0xff:
  file.mimetype==="image/png"?buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
  file.mimetype==="image/webp"?buffer.toString("ascii",0,4)==="RIFF"&&buffer.toString("ascii",8,12)==="WEBP":false;
 if(!valid){if(file.path&&fs.existsSync(file.path))fs.unlinkSync(file.path);return false}return true;
}
app.post("/api/products/:id/image",requireAuth,requirePermission("products.update"),imageUpload.single("image"),async(req,res) =>{
 if(!req.file)return res.status(400).json({error:"Choose a product image"});
 if(!verifyImage(req.file))return res.status(400).json({error:"Image content does not match the selected file type"});
 const product=(await db.prepare("SELECT image_path FROM products WHERE id=?").get(req.params.id));
 if(!product){if(req.file.path)fs.unlinkSync(req.file.path);return res.status(404).json({error:"Product not found"})}
 const filename=req.file.filename||crypto.randomBytes(18).toString("hex")+({ "image/jpeg":".jpg","image/png":".png","image/webp":".webp"}[req.file.mimetype]);
 let imagePath=filename;
 if(db.isPostgres){
  const blob=await putBlob(`products/${filename}`,req.file.buffer,{access:"private",contentType:req.file.mimetype});
  imagePath=blob.url;
 }
 try{await db.prepare("UPDATE products SET image_path=? WHERE id=?").run(imagePath,req.params.id)}
 catch(error){if(db.isPostgres)await deleteBlob(imagePath);throw error}
 if(product.image_path){
  if(db.isPostgres&&/^https:\/\//.test(product.image_path))await deleteBlob(product.image_path);
  else{const previous=path.join(uploadDirectory,path.basename(product.image_path));if(fs.existsSync(previous))fs.unlinkSync(previous)}
 }
 await audit(req,"Image Upload","products",req.params.id,filename,"Inventory");
 res.json({image_url:`/api/files/products/${filename}`});
});
app.get("/api/files/products/:filename",requireAuth,requirePermission("products.view"),async(req,res) =>{
 const filename=path.basename(req.params.filename);
 const product=db.isPostgres
  ?await db.prepare("SELECT image_path FROM products WHERE image_path LIKE ?").get(`%/${filename}`)
  :await db.prepare("SELECT image_path FROM products WHERE image_path=?").get(filename);
 if(!product)return res.sendStatus(404);
 if(db.isPostgres){
  const blob=await getBlob(product.image_path,{access:"private"});
  if(!blob?.stream)return res.sendStatus(404);
  res.setHeader("Content-Type",blob.blob.contentType||"application/octet-stream");
  res.setHeader("Cache-Control","private, no-store");
  return Readable.fromWeb(blob.stream).pipe(res);
 }
 res.sendFile(path.join(uploadDirectory,filename));
});
app.get("/api/inventory/batches",requireAuth,requirePermission("inventory.view"),async(req,res) =>{
 const page=paginate(req),q=`%${req.query.q||""}%`;
 const rows=(await db.prepare("SELECT b.*,p.name product_name,p.sku FROM product_batches b JOIN products p ON p.id=b.product_id WHERE p.name LIKE ? OR p.sku LIKE ? ORDER BY b.expiry_date LIMIT ? OFFSET ?").all(q,q,page.limit,page.offset));
 res.json({rows,page:page.page});
});
app.get("/api/inventory/movements",requireAuth,requirePermission("inventory.view"),async(req,res) =>{
 const page=paginate(req);
 const rows=(await db.prepare("SELECT m.*,p.name product_name,p.sku,u.name staff_name FROM stock_movements m JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT ? OFFSET ?").all(page.limit,page.offset));
 res.json({rows,page:page.page});
});
app.post("/api/inventory/receive",requireAuth,requirePermission("inventory.receive"),async(req,res) =>{
 const b=req.body,quantity=Number(b.quantity),cost=Number(b.purchase_price);
 if(!Number.isInteger(quantity)||quantity<1||!b.product_id||!String(b.batch_number||"").trim()||!b.expiry_date)return res.status(400).json({error:"Product, batch number, positive quantity and expiry date are required"});
 if(!/^\d{4}-\d{2}-\d{2}$/.test(b.expiry_date)||b.expiry_date<new Date().toISOString().slice(0,10))return res.status(400).json({error:"Received batch expiry must be a valid future date"});
 if(!Number.isFinite(cost)||cost<0)return res.status(400).json({error:"Purchase cost must be non-negative"});
 const trx=db.transaction(async()=>{
  const product=(await db.prepare("SELECT id FROM products WHERE id=? AND status='Active'").get(b.product_id));
  if(!product)throw new Error("Active product not found");
  let batch=(await db.prepare("SELECT * FROM product_batches WHERE product_id=? AND batch_number=?").get(b.product_id,b.batch_number.trim()));
  if(batch){if(batch.expiry_date!==b.expiry_date)throw new Error("An existing batch cannot be assigned a different expiry date");(await db.prepare("UPDATE product_batches SET quantity=quantity+?,purchase_price=?,active=1 WHERE id=?").run(quantity,cost,batch.id))}
  else{const r=(await db.prepare("INSERT INTO product_batches(product_id,batch_number,quantity,expiry_date,purchase_price,location) VALUES (?,?,?,?,?,?)").run(b.product_id,b.batch_number.trim(),quantity,b.expiry_date,cost,b.location||"Main Store"));batch={id:r.lastInsertRowid}}
  (await db.prepare("INSERT INTO stock_movements(product_id,batch_id,quantity,type,reason,reference,user_id) VALUES (?,?,?,?,?,?,?)").run(b.product_id,batch.id,quantity,"Received",String(b.reason||"Goods received").slice(0,250),b.reference||null,req.session.user.id));
  return batch.id;
 });
 try{const id=await trx();await audit(req,"Stock Received","product_batches",id,JSON.stringify(b),"Inventory");res.status(201).json({id})}catch(e){res.status(400).json({error:e.message})}
});
app.post("/api/inventory/import",requireAuth,requirePermission("products.create"),async(req,res) =>{
 const text=String(req.body.csv||"");if(!text||text.length>2_000_000)return res.status(400).json({error:"CSV is required and must be under 2 MB"});
 const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/).filter(Boolean);
 const parse=line=>{const out=[];let value="",quoted=false;for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'&&quoted&&line[i+1]==='"'){value+='"';i++}else if(ch==='"')quoted=!quoted;else if(ch===","&&!quoted){out.push(value.trim());value=""}else value+=ch}out.push(value.trim());return out};
 const header=parse(lines.shift()||"").map(v=>v.toLowerCase()),required=["name","sku","selling_price"];
 if(required.some(key=>!header.includes(key)))return res.status(400).json({error:"CSV must include name, sku, selling_price"});
 if(lines.length>1000)return res.status(400).json({error:"Import is limited to 1000 products at a time"});
 const rows=lines.map(line=>Object.fromEntries(header.map((key,i)=>[key,parse(line)[i]||""])));
 const trx=db.transaction(async()=>{
  let inserted=0;for(const row of rows){
   if(!row.name||!row.sku||!Number.isFinite(Number(row.selling_price))||Number(row.selling_price)<0)throw new Error("Every row requires a name, SKU and valid selling price");
   (await db.prepare("INSERT INTO products(name,generic_name,brand,sku,barcode,purchase_price,selling_price,unit,reorder_level,description,status,branch_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(row.name,row.generic_name||"",row.brand||"",row.sku,row.barcode||null,Number(row.purchase_price)||0,Number(row.selling_price),row.unit||"Pack",Number(row.reorder_level)||10,row.description||"","Active",req.session.user.branch_id||1));
   inserted++;
  }return inserted;
 });
 try{const count=await trx();await audit(req,"CSV Import","products",null,`${count} product rows`,"Inventory");res.status(201).json({imported:count})}catch(e){res.status(400).json({error:e.message})}
});

app.get("/api/categories",requireAuth,requirePermission("products.view"),async(_,res) =>res.json((await db.prepare("SELECT * FROM categories WHERE active=1").all())));
app.get("/api/suppliers",requireAuth,requirePermission("suppliers.view"),async(_,res) =>res.json((await db.prepare("SELECT * FROM suppliers WHERE active=1").all())));
app.get("/api/customers",requireAuth,requirePermission("sales.view"),async(req,res) =>res.json((await db.prepare("SELECT * FROM customers WHERE active=1 AND name LIKE ?").all(`%${req.query.q||""}%`))));
app.post("/api/customers",requireAuth,requirePermission("sales.create"),async(req,res) =>{
 const b=req.body,n=(await db.prepare("SELECT COUNT(*) n FROM customers").get()).n+1;
 const r=(await db.prepare("INSERT INTO customers(customer_number,name,phone,email,address) VALUES (?,?,?,?,?)").run(`CUS-${String(n).padStart(5,"0")}`,b.name,b.phone||"",b.email||"",b.address||""));
 await audit(req,"Create","customers",r.lastInsertRowid,JSON.stringify(b)); res.status(201).json({id:r.lastInsertRowid});
});

app.get("/api/patients",requireAuth,async(req,res,next) =>{
 if(!req.session.user.permissions.some(p=>p==="prescriptions.view"||p==="laboratory.orders.view"))return res.status(403).json({error:"Permission denied"});
 next();
},async(req,res) =>res.json((await db.prepare("SELECT * FROM patients WHERE name LIKE ?").all(`%${req.query.q||""}%`))));
app.post("/api/patients",requireAuth,requirePermission("laboratory.orders.create"),async(req,res) =>{
 const b=req.body,n=(await db.prepare("SELECT COUNT(*) n FROM patients").get()).n+1;
 const r=(await db.prepare("INSERT INTO patients(patient_number,name,date_of_birth,sex,phone,email,referring_clinician) VALUES (?,?,?,?,?,?,?)").run(`PAT-${String(n).padStart(5,"0")}`,b.name,b.date_of_birth||null,b.sex||null,b.phone||"",b.email||"",b.referring_clinician||""));
 await audit(req,"Create","patients",r.lastInsertRowid,JSON.stringify(b)); res.status(201).json({id:r.lastInsertRowid});
});

app.get("/api/laboratory/tests",requireAuth,requirePermission("laboratory.orders.view"),async(req,res) =>res.json((await db.prepare("SELECT * FROM laboratory_tests WHERE active=1 AND name LIKE ?").all(`%${req.query.q||""}%`))));
app.post("/api/laboratory/tests",requireAuth,requirePermission("laboratory.tests.manage"),async(req,res) =>{
 const b=req.body;const r=(await db.prepare("INSERT INTO laboratory_tests(name,code,category,sample_type,description,turnaround_time,price,reference_range) VALUES (?,?,?,?,?,?,?,?)").run(b.name,b.code,b.category||"",b.sample_type||"",b.description||"",b.turnaround_time||"",b.price||0,b.reference_range||""));
 await audit(req,"Create","laboratory_tests",r.lastInsertRowid,JSON.stringify(b));res.status(201).json({id:r.lastInsertRowid});
});
app.get("/api/laboratory/orders",requireAuth,requirePermission("laboratory.orders.view"),async(req,res) =>{
 if(req.session.user.role==="Laboratory Technician"){
  return res.json((await db.prepare("SELECT o.*,p.name patient_name,p.patient_number FROM laboratory_orders o JOIN patients p ON p.id=o.patient_id WHERE o.technician_id=? ORDER BY o.id DESC").all(req.session.user.id)));
 }
 res.json((await db.prepare("SELECT o.*,p.name patient_name,p.patient_number FROM laboratory_orders o JOIN patients p ON p.id=o.patient_id ORDER BY o.id DESC").all()));
});
app.post("/api/laboratory/orders",requireAuth,requirePermission("laboratory.orders.create"),async(req,res) =>{
 const b=req.body,n=(await db.prepare("SELECT COUNT(*) n FROM laboratory_orders").get()).n+1;
 if(!(await db.prepare("SELECT 1 FROM patients WHERE id=?").get(b.patient_id)))return res.status(400).json({error:"Patient not found"});
 const technicianId=req.session.user.role==="Laboratory Technician"?req.session.user.id:(b.technician_id||null);
 const trx=db.transaction(async()=>{
  const r=(await db.prepare("INSERT INTO laboratory_orders(order_number,patient_id,status,technician_id,sample_status,collection_date) VALUES (?,?,?,?,?,?)").run(`LAB-${String(n).padStart(5,"0")}`,b.patient_id,"Registered",technicianId,"Awaiting sample",b.collection_date||null));
  for(const testId of b.test_ids||[])(await db.prepare("INSERT INTO laboratory_order_items(order_id,test_id) VALUES (?,?)").run(r.lastInsertRowid,testId));
  return r.lastInsertRowid;
 }); const id=await trx();await audit(req,"Create","laboratory_orders",id,JSON.stringify(b));res.status(201).json({id});
});
app.put("/api/laboratory/orders/:id/status",requireAuth,requirePermission("laboratory.samples.update"),async(req,res) =>{
 const allowed=["Registered","Awaiting sample","Sample collected","In progress","Completed","Awaiting verification","Approved","Released","Cancelled"];
 if(!allowed.includes(req.body.status))return res.status(400).json({error:"Invalid laboratory order status"});
 const order=(await db.prepare("SELECT * FROM laboratory_orders WHERE id=?").get(req.params.id));
 if(!order)return res.status(404).json({error:"Laboratory order not found"});
 if(req.session.user.role==="Laboratory Technician"&&order.technician_id!==req.session.user.id)return res.status(403).json({error:"This order is not assigned to you"});
 if(req.body.status==="Approved"&&!req.session.user.permissions.includes("laboratory.results.verify"))return res.status(403).json({error:"Authorised review is required"});
 if(req.body.status==="Released"&&!req.session.user.permissions.includes("laboratory.results.release"))return res.status(403).json({error:"Authorised report release is required"});
 if(req.body.status==="Released"){
  const pending=(await db.prepare("SELECT COUNT(*) n FROM laboratory_order_items oi LEFT JOIN laboratory_results r ON r.order_item_id=oi.id WHERE oi.order_id=? AND COALESCE(r.status,'')!='Approved'").get(req.params.id)).n;
  if(pending)return res.status(409).json({error:"All order results must be approved before release"});
 }
 (await db.prepare("UPDATE laboratory_orders SET status=?,sample_status=CASE WHEN ?='Sample collected' THEN 'Sample collected' ELSE sample_status END WHERE id=?").run(req.body.status,req.body.status,req.params.id));
 await audit(req,"Status Change","laboratory_orders",req.params.id,req.body.status,"Laboratory");res.json({ok:true});
});
app.get("/api/laboratory/results",requireAuth,async(req,res,next) =>{
 if(!req.session.user.permissions.some(p=>p.startsWith("laboratory.results.")))return res.status(403).json({error:"Permission denied"});
 next();
},async(req,res) =>{
 const where=req.session.user.role==="Laboratory Technician"?"WHERE o.technician_id=?":"";
 const rows=(await db.prepare(`SELECT r.*,t.name test_name,t.code test_code,o.order_number FROM laboratory_results r JOIN laboratory_order_items oi ON oi.id=r.order_item_id JOIN laboratory_tests t ON t.id=oi.test_id JOIN laboratory_orders o ON o.id=oi.order_id ${where}`).all(...(where?[req.session.user.id]:[])));
 res.json(rows);
});
app.put("/api/laboratory/results/:id",requireAuth,async(req,res) =>{
 if(!req.session.user.permissions.includes("laboratory.results.enter"))return res.status(403).json({error:"Permission denied"});
 const b=req.body;
 if(["Approved","Released"].includes(b.status))return res.status(403).json({error:"Only authorised reviewers may approve or release results"});
 const result=(await db.prepare("SELECT r.*,o.technician_id FROM laboratory_results r JOIN laboratory_order_items oi ON oi.id=r.order_item_id JOIN laboratory_orders o ON o.id=oi.order_id WHERE r.id=?").get(req.params.id));
 if(!result)return res.status(404).json({error:"Result not found"});
 if(req.session.user.role==="Laboratory Technician"&&result.technician_id!==req.session.user.id)return res.status(403).json({error:"This order is not assigned to you"});
 if(req.session.user.role==="Laboratory Technician"&&result.entered_by&&result.entered_by!==req.session.user.id)return res.status(403).json({error:"You may only update your own draft result"});
 if(!["Draft","Rejected"].includes(result.status))return res.status(409).json({error:"Only draft or rejected results may be edited"});
 (await db.prepare("UPDATE laboratory_results SET result_value=?,unit=?,reference_range=?,comments=?,status=?,entered_by=? WHERE id=?").run(b.result_value||"",b.unit||"",b.reference_range||"",b.comments||"","Draft",req.session.user.id,req.params.id));
 await audit(req,"Update","laboratory_results",req.params.id,JSON.stringify(b));res.json({ok:true});
});
app.post("/api/laboratory/results/:id/submit",requireAuth,requirePermission("laboratory.results.submit"),async(req,res) =>{
 const result=(await db.prepare("SELECT r.*,o.technician_id FROM laboratory_results r JOIN laboratory_order_items oi ON oi.id=r.order_item_id JOIN laboratory_orders o ON o.id=oi.order_id WHERE r.id=?").get(req.params.id));
 if(!result)return res.status(404).json({error:"Result not found"});
 if(req.session.user.role==="Laboratory Technician"&&(result.technician_id!==req.session.user.id||result.entered_by!==req.session.user.id))return res.status(403).json({error:"You may only submit your own result for an assigned order"});
 if(!["Draft","Rejected"].includes(result.status))return res.status(409).json({error:"Only draft or rejected results may be submitted"});
 (await db.prepare("UPDATE laboratory_results SET status='Submitted',submitted_at=CURRENT_TIMESTAMP WHERE id=?").run(req.params.id));
 await audit(req,"Submit","laboratory_results",req.params.id,"Submitted for verification","Laboratory");
 res.json({ok:true});
});
app.post("/api/laboratory/results/:id/approve",requireAuth,requirePermission("laboratory.results.verify"),async(req,res) =>{
 const result=(await db.prepare("SELECT * FROM laboratory_results WHERE id=?").get(req.params.id));
 if(!result)return res.status(404).json({error:"Result not found"});
 if(req.session.user.role==="Laboratory Technician" || result.entered_by===req.session.user.id)
  return res.status(403).json({error:"Independent review required"});
 if(result.status!=="Submitted")return res.status(409).json({error:"Only submitted results may be approved"});
 (await db.prepare("UPDATE laboratory_results SET status='Approved' WHERE id=?").run(req.params.id));
 (await db.prepare("INSERT INTO laboratory_result_reviews(result_id,reviewer_id,status,notes) VALUES (?,?,?,?)").run(req.params.id,req.session.user.id,"Approved",req.body.notes||""));
 await audit(req,"Approve","laboratory_results",req.params.id,req.body.notes||"","Laboratory");
 res.json({ok:true});
});
app.post("/api/laboratory/results/:id/release",requireAuth,requirePermission("laboratory.results.release"),async(req,res) =>{
 const result=(await db.prepare("SELECT * FROM laboratory_results WHERE id=?").get(req.params.id));
 if(!result || result.status!=="Approved")return res.status(409).json({error:"Only approved results may be released"});
 (await db.prepare("UPDATE laboratory_results SET status='Released' WHERE id=?").run(req.params.id));
 await audit(req,"Release","laboratory_results",req.params.id,"Approved report released","Laboratory");
 res.json({ok:true});
});

app.get("/api/expenses",requireAuth,requirePermission("finance.view"),async(req,res) =>res.json((await db.prepare("SELECT * FROM expenses ORDER BY id DESC").all())));
app.post("/api/expenses",requireAuth,requirePermission("finance.expenses.manage"),async(req,res) =>{
 const b=req.body;r=(await db.prepare("INSERT INTO expenses(category,description,amount,payment_method,created_by) VALUES (?,?,?,?,?)").run(b.category,b.description||"",b.amount,b.payment_method||"Cash",req.session.user.id));
 await audit(req,"Create","expenses",r.lastInsertRowid,JSON.stringify(b));res.status(201).json({id:r.lastInsertRowid});
});

app.post("/api/sales",requireAuth,requirePermission("sales.create"),async(req,res) =>{
 const b=req.body;
 if(!Array.isArray(b.items)||!b.items.length)return res.status(400).json({error:"At least one item is required"});
 const paymentMethod=b.payment_method||"Cash";
 if(!["Cash","M-Pesa","Card","Bank transfer","Account"].includes(paymentMethod))return res.status(400).json({error:"Unsupported payment method"});
 const discount=Number(b.discount||0);
 if(!Number.isFinite(discount)||discount<0)return res.status(400).json({error:"Discount must be a non-negative amount"});
 if(discount>0&&!req.session.user.permissions.includes("sales.discount"))return res.status(403).json({error:"You are not authorised to apply discounts"});
 const trx=db.transaction(async()=>{
  let subtotal=0;const items=[];
  for(const item of b.items){
   const quantity=Number(item.quantity);
   if(!Number.isInteger(quantity)||quantity<1)throw new Error("Each item quantity must be a positive whole number");
   const batch=(await db.prepare("SELECT * FROM product_batches WHERE product_id=? AND active=1 AND quantity>=? AND (expiry_date IS NULL OR expiry_date>=date('now')) ORDER BY expiry_date ASC LIMIT 1").get(item.product_id,quantity));
   if(!batch)throw new Error("Insufficient unexpired batch stock");
   const product=(await db.prepare("SELECT * FROM products WHERE id=? AND status='Active'").get(item.product_id));
   if(!product)throw new Error("Product is unavailable");
   const lineSubtotal=product.selling_price*quantity;subtotal+=lineSubtotal;items.push({product,batch,quantity,lineSubtotal});
  }
  if(discount>subtotal)throw new Error("Discount cannot exceed the subtotal");
  const total=subtotal-discount,cash=paymentMethod==="Cash",received=cash?Number(b.amount_received):0;
  if(cash&&(!Number.isFinite(received)||received<total))throw new Error("Cash received must cover the sale total");
  const number=`SALE-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const status=cash?"Completed":"Pending";
  const sale=(await db.prepare("INSERT INTO sales(sale_number,customer_id,cashier_id,total,payment_method,status,subtotal,discount,amount_paid,change_due) VALUES (?,?,?,?,?,?,?,?,?,?)").run(number,b.customer_id||null,req.session.user.id,total,paymentMethod,status,subtotal,discount,cash?total:0,cash?received-total:0));
  for(const item of items){
   (await db.prepare("INSERT INTO sale_items(sale_id,product_id,batch_id,quantity,unit_price,subtotal) VALUES (?,?,?,?,?,?)").run(sale.lastInsertRowid,item.product.id,item.batch.id,item.quantity,item.product.selling_price,item.lineSubtotal));
   if(cash){
    const changed=(await db.prepare("UPDATE product_batches SET quantity=quantity-? WHERE id=? AND quantity>=? AND active=1 AND (expiry_date IS NULL OR expiry_date>=date('now'))").run(item.quantity,item.batch.id,item.quantity));
    if(!changed.changes)throw new Error("Stock changed during checkout; please retry");
    (await db.prepare("INSERT INTO stock_movements(product_id,batch_id,quantity,type,reason,reference,user_id) VALUES (?,?,?,?,?,?,?)").run(item.product.id,item.batch.id,-item.quantity,"Sale","Point of sale",number,req.session.user.id));
   }
  }
  (await db.prepare("INSERT INTO payments(sale_id,payment_method,amount,reference,status) VALUES (?,?,?,?,?)").run(sale.lastInsertRowid,paymentMethod,total,b.payment_reference||null,cash?"Completed":"Pending"));
  return {id:sale.lastInsertRowid,number,total,status,change_due:cash?received-total:0};
 });
 try{const result=await trx();await audit(req,"Create","sales",result.id,JSON.stringify(result),"Sales");res.status(result.status==="Pending"?202:201).json(result)}catch(e){res.status(400).json({error:e.message})}
});
app.get("/api/sales",requireAuth,requirePermission("sales.view"),async(req,res) =>{
 if(req.session.user.role==="Cashier")
  return res.json((await db.prepare("SELECT * FROM sales WHERE cashier_id=? ORDER BY id DESC").all(req.session.user.id)));
 res.json((await db.prepare("SELECT * FROM sales ORDER BY id DESC").all()));
});
app.post("/api/sales/:id/confirm-payment",requireAuth,requirePermission("sales.payment.confirm"),async(req,res) =>{
 const sale=(await db.prepare("SELECT * FROM sales WHERE id=? AND status='Pending'").get(req.params.id));
 if(!sale)return res.status(404).json({error:"Pending sale not found"});
 if(sale.payment_method==="M-Pesa")return res.status(409).json({error:"Verified Daraja callback handling is not configured; M-Pesa cannot be marked successful"});
 const reference=String(req.body.reference||"").trim();
 if(reference.length<3)return res.status(400).json({error:"A verified payment reference is required"});
 try{
  const trx=db.transaction(async()=>{
   const items=(await db.prepare("SELECT si.*,p.name FROM sale_items si JOIN products p ON p.id=si.product_id WHERE si.sale_id=?").all(sale.id));
   for(const item of items){
    const batch=(await db.prepare("SELECT * FROM product_batches WHERE id=? AND quantity>=? AND active=1 AND (expiry_date IS NULL OR expiry_date>=date('now'))").get(item.batch_id,item.quantity));
    if(!batch)throw new Error(`Insufficient or expired stock for ${item.name}`);
   }
   for(const item of items){
    (await db.prepare("UPDATE product_batches SET quantity=quantity-? WHERE id=?").run(item.quantity,item.batch_id));
    (await db.prepare("INSERT INTO stock_movements(product_id,batch_id,quantity,type,reason,reference,user_id) VALUES (?,?,?,?,?,?,?)").run(item.product_id,item.batch_id,-item.quantity,"Sale","Verified payment",sale.sale_number,req.session.user.id));
   }
   (await db.prepare("UPDATE sales SET status='Completed',amount_paid=total WHERE id=?").run(sale.id));
   (await db.prepare("UPDATE payments SET status='Completed',reference=? WHERE sale_id=? AND status='Pending'").run(reference,sale.id));
  });await trx();
 }catch(e){return res.status(409).json({error:e.message})}
 await audit(req,"Payment Reconciled","sales",sale.id,JSON.stringify({reference}),"Finance");
 res.json({ok:true});
});
app.get("/api/sales/:id/receipt",requireAuth,requirePermission("sales.view"),async(req,res) =>{
 const sale=(await db.prepare("SELECT s.*,u.name cashier,c.name customer FROM sales s LEFT JOIN users u ON u.id=s.cashier_id LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=?").get(req.params.id));
 if(!sale)return res.status(404).json({error:"Receipt not found"});
 if(req.session.user.role==="Cashier"&&sale.cashier_id!==req.session.user.id)return res.status(403).json({error:"Permission denied"});
 const items=(await db.prepare("SELECT p.name,si.quantity,si.unit_price,si.subtotal FROM sale_items si JOIN products p ON p.id=si.product_id WHERE si.sale_id=?").all(sale.id));
 const settings=Object.fromEntries((await db.prepare("SELECT key,value FROM business_settings WHERE key IN ('business_name','phone','email','address')").all()).map(row=>[row.key,row.value]));
 res.json({sale,items,settings});
});
app.get("/api/sales/:id/receipt.pdf",requireAuth,requirePermission("sales.view"),async(req,res) =>{
 const sale=(await db.prepare("SELECT s.*,u.name cashier,c.name customer FROM sales s LEFT JOIN users u ON u.id=s.cashier_id LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=?").get(req.params.id));
 if(!sale)return res.status(404).json({error:"Receipt not found"});
 if(req.session.user.role==="Cashier"&&sale.cashier_id!==req.session.user.id)return res.status(403).json({error:"Permission denied"});
 const items=(await db.prepare("SELECT p.name,si.quantity,si.unit_price,si.subtotal FROM sale_items si JOIN products p ON p.id=si.product_id WHERE si.sale_id=?").all(sale.id));
 const settings=Object.fromEntries((await db.prepare("SELECT key,value FROM business_settings WHERE key IN ('business_name','phone','address')").all()).map(row=>[row.key,row.value]));
 await audit(req,"Receipt Download","sales",sale.id,sale.sale_number,"Sales");
 res.type("application/pdf").attachment(`${sale.sale_number}.pdf`);
 const doc=new PDFDocument({size:"A5",margin:34});doc.pipe(res);
 doc.fillColor("#087f5b").fontSize(17).text(settings.business_name||"Edham Chemist and Laboratory",{align:"center"});
 doc.fillColor("#222").fontSize(9).text([settings.address,settings.phone].filter(Boolean).join(" · "),{align:"center"});
 doc.moveDown().fontSize(9).text(`Receipt: ${sale.sale_number}\nDate: ${sale.created_at}\nCashier: ${sale.cashier||"Staff"}\nCustomer: ${sale.customer||"Walk-in"}`);
 doc.moveDown().font("Helvetica-Bold").text("Item                         Qty          Unit           Total");doc.font("Helvetica");
 const kes=value=>`KES ${Number(value||0).toLocaleString("en-KE",{minimumFractionDigits:2})}`;
 for(const item of items)doc.text(`${item.name.slice(0,22).padEnd(23)} ${String(item.quantity).padStart(3)} ${kes(item.unit_price).padStart(14)} ${kes(item.subtotal).padStart(14)}`);
 doc.moveDown().text(`Subtotal: ${kes(sale.subtotal)}\nDiscount: ${kes(sale.discount)}\nTotal: ${kes(sale.total)}\nPaid: ${kes(sale.amount_paid)}\nChange: ${kes(sale.change_due)}\nPayment: ${sale.payment_method} (${sale.status})`);
 doc.moveDown().text("Thank you for choosing Edham.",{align:"center"});doc.end();
});
app.get("/api/notifications",requireAuth,async(req,res) =>res.json((await db.prepare("SELECT * FROM notifications WHERE user_id=? OR user_id IS NULL ORDER BY id DESC").all(req.session.user.id))));
app.put("/api/notifications/:id/read",requireAuth,async(req,res) =>{(await db.prepare("UPDATE notifications SET read=1 WHERE id=?").run(req.params.id));res.json({ok:true})});
app.get("/api/audit",requireAuth,requirePermission("audit_logs.view"),async(req,res) =>res.json((await db.prepare("SELECT a.*,u.name user_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 100").all())));

function dateRange(req){
 const iso=/^\d{4}-\d{2}-\d{2}$/;
 const valid=value=>{if(!iso.test(value||""))return false;const parsed=new Date(`${value}T00:00:00Z`);return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value};
 if((req.query.start&&!valid(req.query.start))||(req.query.end&&!valid(req.query.end)))throw new Error("Dates must use valid YYYY-MM-DD values");
 let end=valid(req.query.end)?req.query.end:new Date().toISOString().slice(0,10);
 let start=valid(req.query.start)?req.query.start:new Date(Date.now()-29*86400000).toISOString().slice(0,10);
 if(start>end)throw new Error("Start date must not be after end date");
 return {start,end};
}
function reportPermission(type){
 if(["lab"].includes(type))return "reports.laboratory";
 if(["finance","expenses","cashflow"].includes(type))return "reports.financial";
 return "reports.pharmacy";
}
async function reportRows(type,start,end,req){
 const cashier=req.session.user.role==="Cashier";
 const cashierFilter=cashier?" AND s.cashier_id=?":"";
 const cashierParams=cashier?[req.session.user.id]:[];
 if(type==="sales")return (await db.prepare(`SELECT s.sale_number,s.total,s.discount,s.payment_method,s.status,s.created_at,u.name cashier FROM sales s LEFT JOIN users u ON u.id=s.cashier_id WHERE date(s.created_at) BETWEEN ? AND ?${cashierFilter} ORDER BY s.created_at DESC LIMIT 5000`).all(start,end,...cashierParams));
 if(type==="inventory")return (await db.prepare(`SELECT p.name,p.sku,c.name category,p.selling_price,COALESCE(SUM(b.quantity),0) quantity,COALESCE(SUM(b.quantity*b.purchase_price),0) valuation,MIN(b.expiry_date) earliest_expiry FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN product_batches b ON b.product_id=p.id GROUP BY p.id,c.name ORDER BY p.name LIMIT 5000`).all());
 if(type==="lab")return (await db.prepare(`SELECT o.order_number,p.patient_number,o.status,o.sample_status,o.created_at FROM laboratory_orders o JOIN patients p ON p.id=o.patient_id WHERE date(o.created_at) BETWEEN ? AND ? ORDER BY o.created_at DESC LIMIT 5000`).all(start,end));
 if(type==="expenses")return (await db.prepare(`SELECT category,description,amount,payment_method,created_at FROM expenses WHERE date(created_at) BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 5000`).all(start,end));
 if(type==="finance")return (await db.prepare(`SELECT 'Pharmacy revenue' category,COALESCE(SUM(total),0) amount FROM sales WHERE status='Completed' AND date(created_at) BETWEEN ? AND ? UNION ALL SELECT 'Laboratory revenue',COALESCE(SUM(t.price),0) FROM laboratory_orders o JOIN laboratory_order_items oi ON oi.order_id=o.id JOIN laboratory_tests t ON t.id=oi.test_id WHERE o.status IN ('Completed','Approved','Released') AND date(o.created_at) BETWEEN ? AND ? UNION ALL SELECT 'Cost of goods sold',COALESCE(SUM(si.quantity*pb.purchase_price),0) FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN product_batches pb ON pb.id=si.batch_id WHERE s.status='Completed' AND date(s.created_at) BETWEEN ? AND ? UNION ALL SELECT 'Operating expenses',COALESCE(SUM(amount),0) FROM expenses WHERE date(created_at) BETWEEN ? AND ?`).all(start,end,start,end,start,end,start,end));
 if(type==="cashflow")return (await db.prepare(`SELECT date(created_at) date,'Sales' category,total amount FROM sales WHERE date(created_at) BETWEEN ? AND ? AND status='Completed' UNION ALL SELECT date(created_at),'Expense',-amount FROM expenses WHERE date(created_at) BETWEEN ? AND ? ORDER BY date DESC LIMIT 5000`).all(start,end,start,end));
 return null;
}
app.get("/api/analytics",requireAuth,requirePermission("dashboard.view"),async(req,res) =>{
 let range;try{range=dateRange(req)}catch(e){return res.status(400).json({error:e.message})}
 const {start,end}=range,user=req.session.user,own=user.role==="Cashier";
 const salesWhere=own?"AND cashier_id=?":"";
 const params=own?[start,end,user.id]:[start,end];
 const pharmacy=(await db.prepare(`SELECT COALESCE(SUM(total),0) revenue,COUNT(*) transactions,COALESCE(AVG(total),0) average FROM sales WHERE status='Completed' AND date(created_at) BETWEEN ? AND ? ${salesWhere}`).get(...params));
 const lab=(await db.prepare("SELECT COALESCE(SUM(t.price),0) revenue,COUNT(DISTINCT o.id) orders FROM laboratory_orders o JOIN laboratory_order_items oi ON oi.order_id=o.id JOIN laboratory_tests t ON t.id=oi.test_id WHERE o.status IN ('Completed','Approved','Released') AND date(o.created_at) BETWEEN ? AND ?").get(start,end));
 const cogs=(await db.prepare(`SELECT COALESCE(SUM(si.quantity*COALESCE(b.purchase_price,0)),0) amount FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN product_batches b ON b.id=si.batch_id WHERE s.status='Completed' AND date(s.created_at) BETWEEN ? AND ? ${own?"AND s.cashier_id=?":""}`).get(...(own?[start,end,user.id]:[start,end]))).amount;
 const expenses=(await db.prepare("SELECT COALESCE(SUM(amount),0) amount FROM expenses WHERE date(created_at) BETWEEN ? AND ?").get(start,end)).amount;
 const series=(await db.prepare(`SELECT date(created_at) date,COALESCE(SUM(total),0) revenue,COUNT(*) transactions FROM sales WHERE status='Completed' AND date(created_at) BETWEEN ? AND ? ${salesWhere} GROUP BY date(created_at) ORDER BY date(created_at)`).all(...params));
 const payments=(await db.prepare(`SELECT p.payment_method,COALESCE(SUM(p.amount),0) total FROM payments p JOIN sales s ON s.id=p.sale_id WHERE p.status='Completed' AND date(p.created_at) BETWEEN ? AND ? ${own?"AND s.cashier_id=?":""} GROUP BY p.payment_method`).all(...params));
 const expenseCategories=(await db.prepare("SELECT category,SUM(amount) total FROM expenses WHERE date(created_at) BETWEEN ? AND ? GROUP BY category ORDER BY total DESC").all(start,end));
 const topProducts=(await db.prepare(`SELECT p.name,SUM(si.quantity) quantity,SUM(si.subtotal) revenue FROM sale_items si JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id WHERE s.status='Completed' AND date(s.created_at) BETWEEN ? AND ? ${own?"AND s.cashier_id=?":""} GROUP BY p.id ORDER BY quantity DESC LIMIT 8`).all(...params));
 const categoryStock=(await db.prepare("SELECT COALESCE(c.name,'Uncategorised') category,SUM(b.quantity*b.purchase_price) valuation FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN product_batches b ON b.product_id=p.id GROUP BY c.id ORDER BY valuation DESC").all());
 const labCategories=(await db.prepare("SELECT t.category,COUNT(*) count FROM laboratory_order_items oi JOIN laboratory_orders o ON o.id=oi.order_id JOIN laboratory_tests t ON t.id=oi.test_id WHERE date(o.created_at) BETWEEN ? AND ? GROUP BY t.category ORDER BY count DESC").all(start,end));
 const inventory=(await db.prepare("SELECT COUNT(DISTINCT p.id) products,COALESCE(SUM(b.quantity*b.purchase_price),0) valuation,SUM(CASE WHEN b.expiry_date<date('now') THEN b.quantity ELSE 0 END) expired_quantity,SUM(CASE WHEN b.expiry_date>=date('now') AND b.expiry_date<=date('now','+30 day') THEN b.quantity ELSE 0 END) near_expiry_quantity FROM products p LEFT JOIN product_batches b ON b.product_id=p.id WHERE p.status='Active'").get());
 const lowStock=(await db.prepare("SELECT COUNT(*) n FROM (SELECT p.id FROM products p LEFT JOIN product_batches b ON b.product_id=p.id GROUP BY p.id HAVING COALESCE(SUM(CASE WHEN b.expiry_date>=date('now') THEN b.quantity ELSE 0 END),0)<=p.reorder_level)").get()).n;
 const totals={pharmacyRevenue:pharmacy.revenue,laboratoryRevenue:lab.revenue,revenue:pharmacy.revenue+lab.revenue,transactions:pharmacy.transactions,averageTransaction:pharmacy.average,costOfGoodsSold:cogs,grossProfit:pharmacy.revenue-cogs,operatingExpenses:expenses,netOperatingResult:pharmacy.revenue-cogs-expenses,labOrders:lab.orders,...inventory,lowStock};
 const canFinancial=user.permissions.includes("reports.financial");
 const canPharmacySales=user.permissions.includes("sales.view");
 const canLab=user.permissions.includes("laboratory.orders.view");
 if(!canFinancial){delete totals.laboratoryRevenue;delete totals.revenue;delete totals.costOfGoodsSold;delete totals.grossProfit;delete totals.operatingExpenses;delete totals.netOperatingResult;delete totals.valuation}
 if(!canPharmacySales){delete totals.pharmacyRevenue;delete totals.transactions;delete totals.averageTransaction}
 if(!canLab){delete totals.labOrders}
 res.json({period:range,totals,series:canPharmacySales?series:[],payments:canPharmacySales?payments:[],expenseCategories:canFinancial?expenseCategories:[],topProducts:canPharmacySales?topProducts:[],categoryStock:!own&&(canFinancial||user.permissions.includes("inventory.adjust"))?categoryStock:[],labCategories:canLab?labCategories:[]});
});
app.get("/api/report/:type",requireAuth,async(req,res) =>{
 const permission=reportPermission(req.params.type);
 if(!req.session.user.permissions.includes(permission))return res.status(403).json({error:"Permission denied"});
 let range,rows;try{range=dateRange(req);rows=await reportRows(req.params.type,range.start,range.end,req)}catch(e){return res.status(400).json({error:e.message})}
 if(!rows)return res.status(404).json({error:"Unknown report"});
 res.json({period:range,rows,total:rows.reduce((sum,row)=>sum+Number(row.total||row.amount||0),0)});
});
app.get("/api/reports/:type/export",requireAuth,async(req,res,next) =>{
 const type=req.params.type,permission=reportPermission(type);
 if(!req.session.user.permissions.includes(permission))return res.status(403).json({error:"Permission denied"});
 let range,rows;try{range=dateRange(req);rows=await reportRows(type,range.start,range.end,req)}catch(e){return res.status(400).json({error:e.message})}
 if(!rows)return res.status(404).json({error:"Unknown report"});
 await audit(req,"Export","report",null,JSON.stringify({type,format:req.query.format,period:range}),"Reports");
 const format=String(req.query.format||"csv").toLowerCase(),filename=`edham-${type}-${range.start}-${range.end}`;
 const columns=rows.length?Object.keys(rows[0]):["No data"];
 if(format==="csv"){
  const safe=value=>{if(typeof value==="number")return String(value);let text=String(value??"");if(/^[\s]*[=+\-@]/.test(text))text="'"+text;return `"${text.replace(/"/g,'""')}"`};
  res.type("text/csv").attachment(filename+".csv").send([columns.map(safe).join(","),...rows.map(row=>columns.map(c=>safe(row[c])).join(","))].join("\r\n"));
  return;
 }
 if(format==="xlsx"){
  const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet(type.slice(0,31));
  sheet.addRow(columns);sheet.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"}};sheet.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF087F5B"}};
  for(const row of rows)sheet.addRow(columns.map(c=>row[c]??""));
  sheet.columns=columns.map((key,i)=>({key,width:Math.min(36,Math.max(key.length+2,...rows.slice(0,100).map(row=>String(row[key]??"").length+2)))}));
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").attachment(filename+".xlsx");
  return workbook.xlsx.write(res).then(()=>res.end()).catch(next);
 }
 if(format==="pdf"){
  res.type("application/pdf").attachment(filename+".pdf");
  const doc=new PDFDocument({size:"A4",layout:"landscape",margin:36});doc.pipe(res);
  doc.fillColor("#087f5b").fontSize(20).text("Edham Chemist and Laboratory",{align:"center"});
  doc.fillColor("#17332b").fontSize(14).text(`${type[0].toUpperCase()+type.slice(1)} report`,{align:"center"});
  doc.fontSize(9).text(`Period: ${range.start} to ${range.end}  |  Generated: ${new Date().toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})}`,{align:"center"});
  doc.moveDown();let x=36,y=doc.y;const colWidth=(doc.page.width-72)/columns.length;
  doc.font("Helvetica-Bold").fontSize(8);columns.forEach((c,i)=>doc.text(String(c),x+i*colWidth,y,{width:colWidth-4,ellipsis:true}));
  y+=20;doc.font("Helvetica").fontSize(7);
  for(const row of rows){if(y>doc.page.height-45){doc.addPage();y=36}
   columns.forEach((c,i)=>doc.text(String(row[c]??""),x+i*colWidth,y,{width:colWidth-4,ellipsis:true}));
   y+=17;doc.moveTo(36,y-2).lineTo(doc.page.width-36,y-2).strokeColor("#e4ece8").stroke();
  }
  doc.fontSize(8).fillColor("#66756f").text("Confidential business report. Patient information is restricted to authorised users.",36,doc.page.height-30,{align:"center"});
  doc.end();return;
 }
 res.status(400).json({error:"Export format must be csv, xlsx, or pdf"});
});
app.get("/api/users",requireAuth,requirePermission("users.view"),async(req,res) =>{
 res.json((await db.prepare("SELECT u.id,u.name,u.email,u.role,u.active,u.last_login,u.created_at,u.branch_id,u.employee_number,u.phone,u.job_title,u.department,u.profile_photo,b.name branch_name FROM users u LEFT JOIN branches b ON b.id=u.branch_id ORDER BY u.name").all()));
});
app.post("/api/users",requireAuth,requirePermission("users.create"),async(req,res) =>{
 const b=req.body;
 if(!b.name||!b.email||!b.password||!b.role)return res.status(400).json({error:"Name, email, password and role are required"});
 if(!ROLE_NAMES.includes(b.role))return res.status(400).json({error:"Invalid staff role"});
 if(req.session.user.role!=="Super Administrator")return res.status(403).json({error:"Only Super Administrators may create staff accounts"});
 try{
  const r=(await db.prepare("INSERT INTO users(name,email,password_hash,role,active,branch_id,employee_number,phone,job_title,department) VALUES (?,?,?,?,?,?,?,?,?,?)").run(b.name,b.email,bcrypt.hashSync(b.password,10),b.role,b.active===false?0:1,b.branch_id||req.session.user.branch_id,b.employee_number||null,b.phone||null,b.job_title||null,b.department||null));
  await audit(req,"Create","users",r.lastInsertRowid,JSON.stringify({name:b.name,email:b.email,role:b.role,branch_id:b.branch_id||req.session.user.branch_id}),"Users");
  res.status(201).json({id:r.lastInsertRowid});
 }catch(e){res.status(400).json({error:"Email or account already exists"})}
});
app.put("/api/users/:id",requireAuth,requirePermission("users.update"),async(req,res) =>{
 const target=(await db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id));
 if(!target)return res.status(404).json({error:"User not found"});
 const b=req.body;
 if(b.role&&!ROLE_NAMES.includes(b.role))return res.status(400).json({error:"Invalid staff role"});
 if(b.role&&b.role!==target.role&&(!req.session.user.permissions.includes("roles.assign")||req.session.user.role!=="Super Administrator"))return res.status(403).json({error:"Only Super Administrators may change staff roles"});
 if(b.active!==undefined&&Boolean(b.active)!==Boolean(target.active)&&!req.session.user.permissions.includes("users.deactivate"))return res.status(403).json({error:"Permission denied"});
 if(target.role==="Super Administrator" && (b.active===false||(b.role&&b.role!=="Super Administrator"))){
  const superCount=(await db.prepare("SELECT COUNT(*) n FROM users WHERE role='Super Administrator' AND active=1").get()).n;
  if(superCount<=1)return res.status(409).json({error:"Cannot deactivate the last active Super Administrator"});
 }
 (await db.prepare("UPDATE users SET role=COALESCE(?,role),active=COALESCE(?,active),branch_id=COALESCE(?,branch_id),name=COALESCE(?,name),phone=COALESCE(?,phone),job_title=COALESCE(?,job_title),department=COALESCE(?,department),employee_number=COALESCE(?,employee_number) WHERE id=?").run(b.role??null,b.active===undefined?null:(b.active?1:0),b.branch_id??null,b.name??null,b.phone??null,b.job_title??null,b.department??null,b.employee_number??null,req.params.id));
 if(b.password){(await db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(bcrypt.hashSync(b.password,10)))}
 await audit(req,"Update","users",req.params.id,JSON.stringify(b),"Users");
 res.json({ok:true});
});
app.post("/api/users/:id/photo",requireAuth,requirePermission("users.update"),imageUpload.single("image"),async(req,res) =>{
 if(!req.file)return res.status(400).json({error:"Choose a profile photograph"});
 if(!verifyImage(req.file))return res.status(400).json({error:"Image content does not match the selected file type"});
 const user=(await db.prepare("SELECT profile_photo FROM users WHERE id=?").get(req.params.id));
 if(!user){if(req.file.path)fs.unlinkSync(req.file.path);return res.status(404).json({error:"Staff account not found"})}
 const filename=req.file.filename||crypto.randomBytes(18).toString("hex")+({ "image/jpeg":".jpg","image/png":".png","image/webp":".webp"}[req.file.mimetype]);
 let photoPath=filename;
 if(db.isPostgres){
  const blob=await putBlob(`staff/${filename}`,req.file.buffer,{access:"private",contentType:req.file.mimetype});
  photoPath=blob.url;
 }
 try{await db.prepare("UPDATE users SET profile_photo=? WHERE id=?").run(photoPath,req.params.id)}
 catch(error){if(db.isPostgres)await deleteBlob(photoPath);throw error}
 if(user.profile_photo){
  if(db.isPostgres&&/^https:\/\//.test(user.profile_photo))await deleteBlob(user.profile_photo);
  else{const previous=path.join(uploadDirectory,path.basename(user.profile_photo));if(fs.existsSync(previous))fs.unlinkSync(previous)}
 }
 await audit(req,"Profile Photo Upload","users",req.params.id,filename,"Users");res.json({photo_url:`/api/files/staff/${filename}`});
});
app.get("/api/files/staff/:filename",requireAuth,requirePermission("users.view"),async(req,res) =>{
 const filename=path.basename(req.params.filename);
 const user=db.isPostgres
  ?await db.prepare("SELECT profile_photo FROM users WHERE profile_photo LIKE ?").get(`%/${filename}`)
  :await db.prepare("SELECT profile_photo FROM users WHERE profile_photo=?").get(filename);
 if(!user)return res.sendStatus(404);
 if(db.isPostgres){
  const blob=await getBlob(user.profile_photo,{access:"private"});
  if(!blob?.stream)return res.sendStatus(404);
  res.setHeader("Content-Type",blob.blob.contentType||"application/octet-stream");
  res.setHeader("Cache-Control","private, no-store");
  return Readable.fromWeb(blob.stream).pipe(res);
 }
 res.sendFile(path.join(uploadDirectory,filename));
});
app.get("/api/roles/permissions",requireAuth,requirePermission("roles.view"),async(req,res) =>{
 res.json({roles:ROLE_NAMES,permissions:(await db.prepare("SELECT * FROM permissions ORDER BY module,key").all()),assignments:await Promise.all(ROLE_NAMES.map(async role=>({role,permissions:await effectivePermissions(role)})))});
});
app.put("/api/roles/:role/permissions",requireAuth,requirePermission("roles.assign"),async(req,res) =>{
 if(req.session.user.role!=="Super Administrator")return res.status(403).json({error:"Only Super Administrators may change role permissions"});
 if(!ROLE_NAMES.includes(req.params.role))return res.status(404).json({error:"Unknown role"});
 if(req.params.role==="Super Administrator")return res.status(403).json({error:"The Super Administrator permission set is unrestricted"});
 const trx=db.transaction(async()=>{
  (await db.prepare("DELETE FROM role_permission_assignments WHERE role=?").run(req.params.role));
  const requested=new Set(req.body.permissions||[]);
  for(const row of (await db.prepare("SELECT key FROM permissions").all())){
   (await db.prepare("INSERT INTO role_permission_assignments(role,permission_key,allowed) VALUES (?,?,?)").run(req.params.role,row.key,requested.has(row.key)?1:0));
  }
 });
 await trx();await audit(req,"Permission Change","roles",0,JSON.stringify({role:req.params.role,permissions:req.body.permissions||[]}),"Users");
 res.json({ok:true});
});
app.post("/api/inventory/adjust",requireAuth,requirePermission("inventory.adjust"),async(req,res) =>{
 const b=req.body;if(!b.product_id||!b.quantity||!b.reason)return res.status(400).json({error:"Product, quantity and reason are required"});
 const trx=db.transaction(async()=>{
  let batch=b.batch_id?(await db.prepare("SELECT * FROM product_batches WHERE id=?").get(b.batch_id)):(await db.prepare("SELECT * FROM product_batches WHERE product_id=? ORDER BY id LIMIT 1").get(b.product_id));
  if(!batch)throw new Error("Stock batch not found");
  if(batch.product_id!==Number(b.product_id))throw new Error("Batch does not belong to this product");
  const newQty=batch.quantity+Number(b.quantity);if(newQty<0)throw new Error("Adjustment cannot create negative stock");
  (await db.prepare("UPDATE product_batches SET quantity=? WHERE id=?").run(newQty,batch.id));
  (await db.prepare("INSERT INTO stock_movements(product_id,batch_id,quantity,type,reason,reference,user_id) VALUES (?,?,?,?,?,?,?)").run(b.product_id,batch.id,Number(b.quantity),"Adjustment",b.reason,"Manual adjustment",req.session.user.id));
 });try{await trx();await audit(req,"Stock Adjustment","product_batches",b.batch_id||b.product_id,JSON.stringify(b),"Inventory");res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}
});
app.post("/api/sales/:id/refund",requireAuth,requirePermission("sales.refund"),async(req,res) =>{
 const sale=(await db.prepare("SELECT * FROM sales WHERE id=?").get(req.params.id));
 if(!sale)return res.status(404).json({error:"Sale not found"});
 if(req.session.user.role==="Cashier" && sale.cashier_id!==req.session.user.id)return res.status(403).json({error:"Cashiers may refund only their own sales"});
 (await db.prepare("INSERT INTO refunds(sale_id,quantity,amount,reason,created_by) VALUES (?,?,?,?,?)").run(sale.id,req.body.quantity||null,req.body.amount||sale.total,req.body.reason||"Refund",req.session.user.id));
 (await db.prepare("UPDATE sales SET status='Refunded' WHERE id=?").run(sale.id));
 await audit(req,"Refund","sales",sale.id,JSON.stringify(req.body),"Sales");
 res.json({ok:true});
});
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:"An unexpected server error occurred"})});

if(require.main===module){
 databaseReady.then(()=>app.listen(port,()=>console.log(`Edham system running at http://localhost:${port}`))).catch(error=>{
  console.error(`Database initialization failed: ${error.message}`);
  process.exitCode=1;
 });
}

app.locals.database=db;
module.exports=app;
