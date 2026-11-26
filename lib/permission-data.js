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

const matrix = {
  "Super Administrator": permissionKeys.map(permission => permission[0]),
  "Pharmacy Administrator":["dashboard.view","products.view","products.create","products.update","inventory.view","inventory.receive","inventory.adjust","inventory.transfer","sales.view","sales.create","sales.discount","sales.refund","sales.payment.confirm","prescriptions.view","suppliers.view","suppliers.manage","purchases.manage","finance.view","reports.pharmacy","users.view","users.update"],
  "Pharmacist":["dashboard.view","products.view","inventory.view","sales.view","prescriptions.view","prescriptions.create","prescriptions.verify","prescriptions.dispense","customers.view","reports.pharmacy"],
  "Cashier":["dashboard.view","products.view","inventory.view","sales.view","sales.create","sales.refund","customers.view"],
  "Laboratory Technician":["dashboard.view","laboratory.orders.view","laboratory.orders.create","laboratory.samples.update","laboratory.results.enter","laboratory.results.submit"],
  "Laboratory Administrator":["dashboard.view","laboratory.tests.manage","laboratory.orders.view","laboratory.orders.create","laboratory.samples.update","laboratory.results.enter","laboratory.results.submit","laboratory.results.verify","laboratory.results.release","reports.laboratory","settings.manage","suppliers.view"],
  "Inventory / Stock Manager":["dashboard.view","products.view","products.create","products.update","inventory.view","inventory.receive","inventory.adjust","inventory.transfer","suppliers.view","purchases.manage","reports.pharmacy"],
  "Accountant":["dashboard.view","sales.view","sales.payment.confirm","suppliers.view","purchases.manage","finance.view","finance.expenses.manage","reports.pharmacy","reports.laboratory","reports.financial"]
};

module.exports = { permissionKeys, matrix };
