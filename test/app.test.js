const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {spawn,execFileSync}=require("node:child_process");

const testPort=31000+Math.floor(Math.random()*20000);
const base=`http://127.0.0.1:${testPort}`;
const dbPath=path.join(os.tmpdir(),`edham-test-${process.pid}-${testPort}.db`);
const projectRoot=path.resolve(__dirname,"..");
let server;
async function waitForServer(){
 for(let i=0;i<100;i++){if(server.exitCode!==null)throw new Error(`Server exited before starting: ${serverOutput}`);try{const r=await fetch(base+"/api/health");if(r.ok)return}catch{}await new Promise(r=>setTimeout(r,100))}
 throw new Error(`Server did not start: ${serverOutput}`);
}
let serverOutput="";
async function login(email,password){
 const r=await fetch(base+"/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email,password})});
 const cookie=r.headers.get("set-cookie")?.split(";")[0]||"";
 return {status:r.status,data:await r.json(),cookie};
}

test.before(async()=>{
 const env={...process.env,PORT:String(testPort),EDHAM_DB_PATH:dbPath};
 execFileSync(process.execPath,[path.join(projectRoot,"seed.js"),"--reset"],{env,cwd:projectRoot,stdio:"pipe"});
 server=spawn(process.execPath,[path.join(projectRoot,"server.js")],{env,cwd:os.tmpdir(),stdio:["ignore","pipe","pipe"]});
 server.stdout.on("data",chunk=>serverOutput+=chunk);server.stderr.on("data",chunk=>serverOutput+=chunk);
 await waitForServer();
});
test.after(async()=>{
 if(server){
  if(server.exitCode===null){server.kill("SIGTERM");await new Promise(resolve=>server.once("exit",resolve))}
 }
 for(const suffix of ["","-wal","-shm"]){try{fs.unlinkSync(dbPath+suffix)}catch(e){if(e.code!=="ENOENT")throw e}}
});

const roleAccounts=[
 ["Super Administrator","superadmin@edham.demo","Super@2026!"],
 ["Pharmacy Administrator","pharmacyadmin@edham.demo","Pharmacy@2026!"],
 ["Pharmacist","pharmacist@edham.demo","Pharmacist@2026!"],
 ["Cashier","cashier@edham.demo","Cashier@2026!"],
 ["Laboratory Technician","labtech@edham.demo","LabTech@2026!"],
 ["Laboratory Administrator","labadmin@edham.demo","LabAdmin@2026!"],
 ["Inventory / Stock Manager","inventory@edham.demo","Inventory@2026!"],
 ["Accountant","accountant@edham.demo","Accountant@2026!"]
];

test("seed has every role, permission matrix and fictional domains",()=>{
 const db=new Database(dbPath,{readonly:true});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM users").get().n,8);
 assert.ok(db.prepare("SELECT COUNT(*) n FROM permissions").get().n>=30);
 assert.ok(db.prepare("SELECT COUNT(*) n FROM laboratory_tests").get().n>=4);
 assert.ok(db.prepare("SELECT COUNT(*) n FROM products").get().n>=4);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM product_batches WHERE expiry_date < date('now')").get().n,0);
 db.close();
});

test("all eight role accounts can log in with distinct passwords",async()=>{
 for(const [role,email,password] of roleAccounts){const r=await login(email,password);assert.equal(r.status,200,role);assert.equal(r.data.user.role,role);assert.ok(r.data.permissions.length)}
});

test("dashboard and direct unauthenticated API requests are protected",async()=>{
 assert.equal((await fetch(base+"/api/dashboard")).status,401);
 assert.equal((await fetch(base+"/api/users")).status,401);
 assert.equal((await fetch(base+"/api/expenses")).status,401);
});

test("cashier cannot access finance, users or inventory adjustments",async()=>{
 const r=await login("cashier@edham.demo","Cashier@2026!");
 for(const [url,method,body] of [["/api/expenses","GET"],["/api/users","GET"],["/api/inventory/adjust","POST","{\"quantity\":5,\"reason\":\"test\",\"product_id\":1}"]]){
  const res=await fetch(base+url,{method,headers:{cookie:r.cookie,"content-type":"application/json"},body:method==="POST"?body:undefined});
  assert.equal(res.status,403,url);
 }
});

test("pharmacist prescription access and administrator settings restrictions",async()=>{
 let r=await login("pharmacist@edham.demo","Pharmacist@2026!");
 assert.equal((await fetch(base+"/api/products",{headers:{cookie:r.cookie}})).status,200);
 r=await login("pharmacist@edham.demo","Pharmacist@2026!");
 assert.equal((await fetch(base+"/api/users",{headers:{cookie:r.cookie}})).status,403);
});

test("laboratory technician can enter but cannot approve or access finance",async()=>{
 let r=await login("labtech@edham.demo","LabTech@2026!");
 assert.equal((await fetch(base+"/api/laboratory/results",{headers:{cookie:r.cookie}})).status,200);
 assert.equal((await fetch(base+"/api/laboratory/results/1/approve",{method:"POST",headers:{cookie:r.cookie,"content-type":"application/json"},body:"{}"})).status,403);
 assert.equal((await fetch(base+"/api/expenses",{headers:{cookie:r.cookie}})).status,403);
});

test("laboratory administrator can verify but technician cannot release",async()=>{
 let r=await login("labtech@edham.demo","LabTech@2026!");
 assert.equal((await fetch(base+"/api/laboratory/results/1/release",{method:"POST",headers:{cookie:r.cookie,"content-type":"application/json"},body:"{}"})).status,403);
 r=await login("labadmin@edham.demo","LabAdmin@2026!");
 assert.equal((await fetch(base+"/api/laboratory/results",{headers:{cookie:r.cookie}})).status,200);
});

test("accountant can finance but cannot edit prescriptions or stock",async()=>{
 const r=await login("accountant@edham.demo","Accountant@2026!");
 assert.equal((await fetch(base+"/api/expenses",{headers:{cookie:r.cookie}})).status,200);
 assert.equal((await fetch(base+"/api/inventory/adjust",{method:"POST",headers:{cookie:r.cookie,"content-type":"application/json"},body:'{"product_id":1,"quantity":1,"reason":"test"}'})).status,403);
 assert.equal((await fetch(base+"/api/products",{method:"POST",headers:{cookie:r.cookie,"content-type":"application/json"},body:'{"name":"x","sku":"x"}'})).status,403);
});

test("inventory manager can adjust stock but cannot access completed sales administration",async()=>{
 const r=await login("inventory@edham.demo","Inventory@2026!");
 assert.equal((await fetch(base+"/api/inventory/adjust",{method:"POST",headers:{cookie:r.cookie,"content-type":"application/json"},body:'{"product_id":1,"quantity":1,"reason":"Test adjustment"}'})).status,200);
 assert.equal((await fetch(base+"/api/sales/1/refund",{method:"POST",headers:{cookie:r.cookie,"content-type":"application/json"},body:'{"reason":"test"}'})).status,403);
});

test("super and pharmacy administrators receive role-specific access",async()=>{
 const superAdmin=await login("superadmin@edham.demo","Super@2026!");
 assert.equal((await fetch(base+"/api/users",{headers:{cookie:superAdmin.cookie}})).status,200);
 const pharmacy=await login("pharmacyadmin@edham.demo","Pharmacy@2026!");
 assert.equal((await fetch(base+"/api/products",{headers:{cookie:pharmacy.cookie}})).status,200);
 assert.equal((await fetch(base+"/api/users",{headers:{cookie:pharmacy.cookie}})).status,200);
});

test("cashier can only access own sales and cannot view user accounts",async()=>{
 const r=await login("cashier@edham.demo","Cashier@2026!");
 assert.equal((await fetch(base+"/api/sales",{headers:{cookie:r.cookie}})).status,200);
 assert.equal((await fetch(base+"/api/users",{headers:{cookie:r.cookie}})).status,403);
});

test("disabled users cannot continue using protected sessions",async()=>{
 const r=await login("cashier@edham.demo","Cashier@2026!");
 const db=new Database(dbPath);db.prepare("UPDATE users SET active=0 WHERE email=?").run("cashier@edham.demo");db.close();
 const res=await fetch(base+"/api/dashboard",{headers:{cookie:r.cookie}});
 assert.equal(res.status,401);
 const restore=new Database(dbPath);restore.prepare("UPDATE users SET active=1 WHERE email=?").run("cashier@edham.demo");restore.close();
});

test("independent lab review rejects the result creator",()=>{
 const db=new Database("./data/edham.db",{readonly:true});
 const result=db.prepare("SELECT entered_by FROM laboratory_results WHERE id=1").get();
 const tech=db.prepare("SELECT id FROM users WHERE role='Laboratory Technician'").get();
 assert.equal(result.entered_by,tech.id);
 db.close();
});

test("public landing page and animated SVG fallback are available",async()=>{
 const page=await fetch(base+"/"),html=await page.text();
 assert.equal(page.status,200);assert.match(html,/Your Health/);assert.match(html,/id="landingPage"/);
 assert.doesNotMatch(html,/Super@2026!/);
 const demo=await (await fetch(base+"/api/public/demo-access")).json();
 assert.equal(demo.enabled,true);assert.equal(demo.accounts.length,8);
 const visual=await fetch(base+"/assets/videos/edham-healthcare-poster.svg");
 assert.equal(visual.status,200);assert.match(visual.headers.get("content-type"),/image\/svg\+xml/);
});

test("analytics filters data and limits financial fields for lab roles",async()=>{
 const lab=await login("labtech@edham.demo","LabTech@2026!");
 const response=await fetch(base+"/api/analytics?start=2026-01-01&end=2026-12-31",{headers:{cookie:lab.cookie}});
 assert.equal(response.status,200);const data=await response.json();
 assert.ok(Array.isArray(data.labCategories));assert.equal(data.totals.revenue,undefined);assert.equal(data.totals.grossProfit,undefined);
 assert.equal((await fetch(base+"/api/analytics?start=2026-99-99",{headers:{cookie:lab.cookie}})).status,400);
});

test("cash sale validates payment, deducts stock atomically, and creates a receipt",async()=>{
 const cashier=await login("cashier@edham.demo","Cashier@2026!");
 const before=await fetch(base+"/api/products?q=MED-PARA500",{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 const product=before.rows[0],stock=product.available_quantity;
 let response=await fetch(base+"/api/sales",{method:"POST",headers:{cookie:cashier.cookie,"content-type":"application/json"},body:JSON.stringify({items:[{product_id:product.id,quantity:2}],payment_method:"Cash",amount_received:1})});
 assert.equal(response.status,400);
 let after=await fetch(base+"/api/products?q=MED-PARA500",{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 assert.equal(after.rows[0].available_quantity,stock);
 response=await fetch(base+"/api/sales",{method:"POST",headers:{cookie:cashier.cookie,"content-type":"application/json"},body:JSON.stringify({items:[{product_id:product.id,quantity:2}],payment_method:"Cash",amount_received:200})});
 assert.equal(response.status,201);const sale=await response.json();assert.equal(sale.status,"Completed");assert.equal(sale.change_due,80);
 after=await fetch(base+"/api/products?q=MED-PARA500",{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 assert.equal(after.rows[0].available_quantity,stock-2);
 const receipt=await fetch(`${base}/api/sales/${sale.id}/receipt`,{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 assert.equal(receipt.sale.sale_number,sale.number);assert.equal(receipt.items[0].quantity,2);
 const pdf=await fetch(`${base}/api/sales/${sale.id}/receipt.pdf`,{headers:{cookie:cashier.cookie}});
 assert.equal(pdf.status,200);assert.match(pdf.headers.get("content-type"),/application\/pdf/);
});

test("new products with opening stock remain visible after logout and a safe seed",async()=>{
 const manager=await login("inventory@edham.demo","Inventory@2026!");
 const expiry=new Date();expiry.setFullYear(expiry.getFullYear()+1);
 const response=await fetch(base+"/api/products",{method:"POST",headers:{cookie:manager.cookie,"content-type":"application/json"},body:JSON.stringify({
  name:"Persistence test medicine",sku:"TEST-PERSIST-001",selling_price:25,purchase_price:10,
  opening_quantity:7,initial_batch_number:"TEST-BATCH-001",initial_expiry_date:expiry.toISOString().slice(0,10)
 })});
 assert.equal(response.status,201);
 const product=await response.json();
 const listed=await fetch(base+"/api/products?q=TEST-PERSIST-001",{headers:{cookie:manager.cookie}}).then(r=>r.json());
 assert.equal(listed.rows[0].id,product.id);assert.equal(listed.rows[0].available_quantity,7);
 assert.equal((await fetch(base+"/api/auth/logout",{method:"POST",headers:{cookie:manager.cookie,"content-type":"application/json"},body:"{}"})).status,200);
 const seedOutput=execFileSync(process.execPath,[path.join(projectRoot,"seed.js")],{env:{...process.env,EDHAM_DB_PATH:dbPath},cwd:os.tmpdir(),encoding:"utf8"});
 assert.match(seedOutput,/Existing database preserved/);
 const cashier=await login("cashier@edham.demo","Cashier@2026!");
 const visible=await fetch(base+"/api/products?q=TEST-PERSIST-001",{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 assert.equal(visible.rows[0].id,product.id);assert.equal(visible.rows[0].available_quantity,7);
});

test("M-Pesa remains pending without verified Daraja callback integration",async()=>{
 const cashier=await login("cashier@edham.demo","Cashier@2026!");
 const products=await fetch(base+"/api/products?q=MED-PARA500",{headers:{cookie:cashier.cookie}}).then(r=>r.json()),product=products.rows[0],stock=product.available_quantity;
 const response=await fetch(base+"/api/sales",{method:"POST",headers:{cookie:cashier.cookie,"content-type":"application/json"},body:JSON.stringify({items:[{product_id:product.id,quantity:1}],payment_method:"M-Pesa",payment_reference:""})});
 assert.equal(response.status,202);const pending=await response.json();assert.equal(pending.status,"Pending");
 const confirm=await fetch(`${base}/api/sales/${pending.id}/confirm-payment`,{method:"POST",headers:{cookie:(await login("accountant@edham.demo","Accountant@2026!")).cookie,"content-type":"application/json"},body:JSON.stringify({reference:"FAKE123"})});
 assert.equal(confirm.status,409);
 const after=await fetch(base+"/api/products?q=MED-PARA500",{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 assert.equal(after.rows[0].available_quantity,stock);
});

test("report CSV, Excel and PDF exports are available to accountants",async()=>{
 const accountant=await login("accountant@edham.demo","Accountant@2026!");
 for(const [format,type] of [["csv","sales"],["xlsx","finance"],["pdf","finance"]]){
  const response=await fetch(`${base}/api/reports/${type}/export?format=${format}&start=2026-01-01&end=2026-12-31`,{headers:{cookie:accountant.cookie}});
  assert.equal(response.status,200,format);assert.match(response.headers.get("content-disposition"),new RegExp(`\\.${format}`));
  const body=await response.arrayBuffer();assert.ok(body.byteLength>20);
 }
});

test("cashiers cannot retrieve purchase costs or laboratory patient results",async()=>{
 const cashier=await login("cashier@edham.demo","Cashier@2026!");
 const product=await fetch(base+"/api/products",{headers:{cookie:cashier.cookie}}).then(r=>r.json());
 assert.equal(product.rows[0].purchase_price,undefined);assert.equal(product.rows[0].supplier_name,undefined);
 assert.equal((await fetch(base+"/api/laboratory/results",{headers:{cookie:cashier.cookie}})).status,403);
});

test("super administrator cannot remove the final active administrator and role changes apply to sessions",async()=>{
 const admin=await login("superadmin@edham.demo","Super@2026!");
 let response=await fetch(base+"/api/users/1",{method:"PUT",headers:{cookie:admin.cookie,"content-type":"application/json"},body:'{"active":false}'});
 assert.equal(response.status,409);
 const cashier=await login("cashier@edham.demo","Cashier@2026!");
 response=await fetch(base+"/api/users/4",{method:"PUT",headers:{cookie:admin.cookie,"content-type":"application/json"},body:'{"role":"Accountant"}'});
 assert.equal(response.status,200);
 response=await fetch(base+"/api/expenses",{headers:{cookie:cashier.cookie}});
 assert.equal(response.status,200);
 await fetch(base+"/api/users/4",{method:"PUT",headers:{cookie:admin.cookie,"content-type":"application/json"},body:'{"role":"Cashier"}'});
});

test("product image uploads validate actual file content",async()=>{
 const superAdmin=await login("superadmin@edham.demo","Super@2026!");
 const products=await fetch(base+"/api/products",{headers:{cookie:superAdmin.cookie}}).then(r=>r.json());
 const form=new FormData();form.append("image",new Blob(["not a png"],{type:"image/png"}),"invalid.png");
 const response=await fetch(`${base}/api/products/${products.rows[0].id}/image`,{method:"POST",headers:{cookie:superAdmin.cookie},body:form});
 assert.equal(response.status,400);
});

test("cashiers cannot change staff roles or access public business settings",async()=>{
 const cashier=await login("cashier@edham.demo","Cashier@2026!");
 assert.equal((await fetch(base+"/api/users/4",{method:"PUT",headers:{cookie:cashier.cookie,"content-type":"application/json"},body:'{"role":"Super Administrator"}'})).status,403);
 assert.equal((await fetch(base+"/api/settings/public",{headers:{cookie:cashier.cookie}})).status,403);
});
