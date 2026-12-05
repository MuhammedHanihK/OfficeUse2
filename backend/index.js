import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import ExcelJS from "exceljs";

const app = express();
const port = Number(process.env.PORT || 4000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.resolve(__dirname, "..", "uploads");
const roles = ["superadmin", "admin", "staff"];
const allowedTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);
fs.mkdirSync(uploadDir, { recursive: true });

app.use(cors({ origin: process.env.CLIENT_ORIGIN || "http://localhost:5173" }));
app.use(express.json({ limit: "1mb" }));
app.get("/api/health", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({ status: connected ? "ok" : "database_disconnected" });
});

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: roles, required: true },
  active: { type: Boolean, default: true },
  mustChangePassword: { type: Boolean, default: false },
}, { timestamps: true });
const customerSchema = new mongoose.Schema({
  customerCode: { type: String, unique: true, required: true },
  name: { type: String, required: true, trim: true },
  mobile: { type: String, required: true, trim: true },
  assignedStaff: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  visits: [{ reason: { type: String, required: true }, visitedAt: { type: Date, default: Date.now }, staff: { type: mongoose.Schema.Types.ObjectId, ref: "User" } }],
}, { timestamps: true });
const sopSchema = new mongoose.Schema({
  taskName: { type: String, required: true, trim: true },
  description: { type: String, default: "" },
  requiredDocuments: [{ type: String, trim: true }],
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });
const taskSchema = new mongoose.Schema({
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
  sop: { type: mongoose.Schema.Types.ObjectId, ref: "Sop", default: null },
  staff: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  taskName: { type: String, required: true },
  details: { type: String, default: "" },
  status: { type: String, enum: ["open", "in_progress", "waiting_documents", "completed"], default: "open" },
  requiredDocuments: [{ type: String }],
  documentsReceived: [{ type: String }],
  pendingDocuments: [{ type: String }],
  paymentMethod: { type: String, default: "" },
  amount: { type: Number, min: 0, default: 0 },
}, { timestamps: true });
const documentSchema = new mongoose.Schema({
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
  task: { type: mongoose.Schema.Types.ObjectId, ref: "Task", default: null },
  originalName: { type: String, required: true },
  storedName: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });
const visitSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  loginAt: { type: Date, default: Date.now },
});
const auditSchema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  action: { type: String, required: true },
  targetType: { type: String, required: true },
  targetId: { type: String, default: "" },
  details: { type: String, default: "" },
}, { timestamps: true });

const User = mongoose.model("User", userSchema);
const Customer = mongoose.model("Customer", customerSchema);
const Sop = mongoose.model("Sop", sopSchema);
const Task = mongoose.model("Task", taskSchema);
const CustomerDocument = mongoose.model("CustomerDocument", documentSchema);
const Visit = mongoose.model("Visit", visitSchema);
const AuditLog = mongoose.model("AuditLog", auditSchema);

function auth(allowedRoles = roles) {
  return async (req, res, next) => {
    try {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
      if (!token) return res.status(401).json({ error: "Sign in to continue." });
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(payload.sub).select("-passwordHash");
      if (!user || !user.active) return res.status(401).json({ error: "Account is inactive." });
      if (!allowedRoles.includes(user.role)) return res.status(403).json({ error: "You do not have permission for this action." });
      if (user.mustChangePassword && !["/api/auth/me", "/api/auth/password"].includes(req.originalUrl.split("?")[0])) return res.status(403).json({ error: "Change your temporary password before using the CRM." });
      req.user = user;
      next();
    } catch (error) {
      if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") return res.status(401).json({ error: "Your session is invalid or expired. Sign in again." });
      next(error);
    }
  };
}
const adminRoles = ["superadmin", "admin"];
async function logActivity(actor, action, targetType, targetId = "", details = "") {
  await AuditLog.create({ actor: actor?._id || null, action, targetType, targetId: String(targetId), details });
}
function canAccessCustomer(user, customer) {
  if (user.role !== "staff") return true;
  const allowedUsers = [customer.assignedStaff, customer.createdBy].filter(Boolean).map((reference) => String(reference._id || reference));
  return allowedUsers.includes(String(user._id));
}
function safeUser(user) {
  return { id: user._id, name: user.name, email: user.email, role: user.role, active: user.active, mustChangePassword: user.mustChangePassword };
}
function failIfDbDown(req, res, next) {
  if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: "Database is not connected. Check MONGODB_URI and restart the server." });
  next();
}
app.use("/api", failIfDbDown);

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const user = await User.findOne({ email });
    if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: "Email or password is incorrect." });
    const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: "12h" });
    await Visit.create({ user: user._id });
    await logActivity(user, "login", "user", user.id);
    res.json({ token, user: safeUser(user) });
  } catch (error) { next(error); }
});
app.get("/api/auth/me", auth(), (req, res) => res.json({ user: safeUser(req.user) }));
app.patch("/api/auth/password", auth(), async (req, res, next) => {
  try {
    const password = String(req.body.password || "");
    if (password.length < 12) return res.status(400).json({ error: "Use a password with at least 12 characters." });
    req.user.passwordHash = await bcrypt.hash(password, 12);
    req.user.mustChangePassword = false;
    await req.user.save();
    await logActivity(req.user, "changed_password", "user", req.user.id);
    res.json({ user: safeUser(req.user) });
  } catch (error) { next(error); }
});

app.get("/api/dashboard", auth(), async (req, res, next) => {
  try {
    const customerFilter = req.user.role === "staff" ? { $or: [{ assignedStaff: req.user._id }, { createdBy: req.user._id }] } : {};
    const customers = await Customer.countDocuments(customerFilter);
    const customerIds = (await Customer.find(customerFilter).distinct("_id"));
    const taskFilter = req.user.role === "staff" ? { staff: req.user._id } : {};
    const tasks = await Task.countDocuments(taskFilter);
    const openTasks = await Task.countDocuments({ ...taskFilter, status: { $ne: "completed" } });
    const documents = await CustomerDocument.countDocuments({ customer: { $in: customerIds } });
    const recent = await Visit.find(req.user.role === "staff" ? { user: req.user._id } : {}).sort({ loginAt: -1 }).limit(8).populate("user", "name");
    res.json({ customers, tasks, openTasks, documents, recentVisits: recent });
  } catch (error) { next(error); }
});

app.get("/api/customers", auth(), async (req, res, next) => {
  try {
    const filter = req.user.role === "staff" ? { $or: [{ assignedStaff: req.user._id }, { createdBy: req.user._id }] } : {};
    if (req.query.search) {
      const term = String(req.query.search).trim();
      const searchFilter = [{ name: new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { customerCode: new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { mobile: new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }];
      if (filter.$or) filter.$and = [{ $or: filter.$or }, { $or: searchFilter }];
      else filter.$or = searchFilter;
    }
    const customers = await Customer.find(filter).sort({ updatedAt: -1 }).populate("assignedStaff", "name");
    res.json({ customers });
  } catch (error) { next(error); }
});
app.post("/api/customers", auth(), async (req, res, next) => {
  try {
    const { name, mobile, reason } = req.body;
    if (!String(name || "").trim() || !String(mobile || "").trim() || !String(reason || "").trim()) return res.status(400).json({ error: "Name, mobile number, and visit reason are required." });
    const staffId = req.user.role === "staff" ? req.user._id : req.body.assignedStaff || req.user._id;
    const staff = await User.findOne({ _id: staffId, active: true, role: "staff" });
    if (!staff) return res.status(400).json({ error: "Select an active staff account to assign this customer." });
    const customerCode = `CRM-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const customer = await Customer.create({ customerCode, name: String(name).trim(), mobile: String(mobile).trim(), assignedStaff: staff._id, createdBy: req.user._id, visits: [{ reason: String(reason).trim(), staff: req.user._id }] });
    await logActivity(req.user, "created", "customer", customer.id, customerCode);
    res.status(201).json({ customer: await customer.populate("assignedStaff", "name") });
  } catch (error) { next(error); }
});
app.post("/api/customers/:id/visits", auth(), async (req, res, next) => {
  try {
    const customer = await Customer.findById(req.params.id);
    if (!customer) return res.status(404).json({ error: "Customer not found." });
    if (!canAccessCustomer(req.user, customer)) return res.status(403).json({ error: "This customer is assigned to another staff member." });
    if (!String(req.body.reason || "").trim()) return res.status(400).json({ error: "Visit reason is required." });
    customer.visits.push({ reason: String(req.body.reason).trim(), staff: req.user._id, visitedAt: new Date() });
    await customer.save();
    await logActivity(req.user, "recorded_visit", "customer", customer.id);
    res.json({ customer });
  } catch (error) { next(error); }
});
app.patch("/api/customers/:id", auth(adminRoles), async (req, res, next) => {
  try {
    const updates = {};
    for (const key of ["name", "mobile"]) if (req.body[key] !== undefined) updates[key] = String(req.body[key]).trim();
    if (req.body.assignedStaff) {
      const staff = await User.findOne({ _id: req.body.assignedStaff, role: "staff", active: true });
      if (!staff) return res.status(400).json({ error: "Select an active staff account." });
      updates.assignedStaff = staff._id;
    }
    const customer = await Customer.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true }).populate("assignedStaff", "name");
    if (!customer) return res.status(404).json({ error: "Customer not found." });
    await logActivity(req.user, "updated", "customer", customer.id);
    res.json({ customer });
  } catch (error) { next(error); }
});

app.get("/api/tasks", auth(), async (req, res, next) => {
  try {
    const filter = req.user.role === "staff" ? { staff: req.user._id } : {};
    const tasks = await Task.find(filter).sort({ updatedAt: -1 }).populate("customer", "name customerCode mobile").populate("staff", "name").populate("sop", "taskName");
    res.json({ tasks });
  } catch (error) { next(error); }
});
app.post("/api/tasks", auth(), async (req, res, next) => {
  try {
    const customer = await Customer.findById(req.body.customer);
    if (!customer) return res.status(400).json({ error: "Select an existing customer." });
    if (!canAccessCustomer(req.user, customer)) return res.status(403).json({ error: "This customer is assigned to another staff member." });
    const sop = req.body.sop ? await Sop.findOne({ _id: req.body.sop, active: true }) : null;
    if (req.body.sop && !sop) return res.status(400).json({ error: "Selected SOP was not found or is inactive." });
    const requiredDocuments = sop?.requiredDocuments || [];
    const task = await Task.create({
      customer: customer._id, sop: sop?._id || null, staff: req.user._id,
      taskName: String(req.body.taskName || sop?.taskName || "").trim(),
      details: String(req.body.details || "").trim(),
      status: "open", requiredDocuments, documentsReceived: [], pendingDocuments: [...requiredDocuments],
      paymentMethod: String(req.body.paymentMethod || ""), amount: Number(req.body.amount || 0),
    });
    if (!task.taskName) return res.status(400).json({ error: "Task name is required." });
    await logActivity(req.user, "created", "task", task.id);
    res.status(201).json({ task: await task.populate([{ path: "customer", select: "name customerCode" }, { path: "staff", select: "name" }, { path: "sop", select: "taskName" }]) });
  } catch (error) { next(error); }
});
app.patch("/api/tasks/:id", auth(), async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id).populate("customer", "assignedStaff createdBy");
    if (!task) return res.status(404).json({ error: "Task not found." });
    if (req.user.role === "staff" && (String(task.staff._id || task.staff) !== String(req.user._id) || !canAccessCustomer(req.user, task.customer))) return res.status(403).json({ error: "You can only update your own customer tasks." });
    if (req.body.status && ["open", "in_progress", "waiting_documents", "completed"].includes(req.body.status)) task.status = req.body.status;
    if (req.body.details !== undefined) task.details = String(req.body.details);
    if (req.body.paymentMethod !== undefined) task.paymentMethod = String(req.body.paymentMethod);
    if (req.body.amount !== undefined) {
      const amount = Number(req.body.amount);
      if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: "Amount must be a non-negative number." });
      task.amount = amount;
    }
    if (req.body.documentsReceived !== undefined) {
      if (!Array.isArray(req.body.documentsReceived) || req.body.documentsReceived.some((name) => !task.requiredDocuments.includes(name))) return res.status(400).json({ error: "Received documents must be selected from this task's SOP checklist." });
      task.documentsReceived = [...new Set(req.body.documentsReceived)];
      task.pendingDocuments = task.requiredDocuments.filter((name) => !task.documentsReceived.includes(name));
      if (task.pendingDocuments.length && task.status === "completed") task.status = "waiting_documents";
    }
    await task.save();
    await logActivity(req.user, "updated", "task", task.id);
    res.json({ task });
  } catch (error) { next(error); }
});

app.get("/api/sops", auth(), async (req, res, next) => {
  try { res.json({ sops: await Sop.find({ active: true }).sort({ taskName: 1 }) }); }
  catch (error) { next(error); }
});
app.post("/api/sops", auth(adminRoles), async (req, res, next) => {
  try {
    const taskName = String(req.body.taskName || "").trim();
    if (!taskName) return res.status(400).json({ error: "SOP task name is required." });
    const sop = await Sop.create({ taskName, description: String(req.body.description || "").trim(), requiredDocuments: Array.isArray(req.body.requiredDocuments) ? req.body.requiredDocuments.map(String).map((x) => x.trim()).filter(Boolean) : [], createdBy: req.user._id });
    await logActivity(req.user, "created", "sop", sop.id);
    res.status(201).json({ sop });
  } catch (error) { next(error); }
});
app.patch("/api/sops/:id", auth(adminRoles), async (req, res, next) => {
  try {
    const updates = {};
    if (req.body.taskName !== undefined) updates.taskName = String(req.body.taskName).trim();
    if (req.body.description !== undefined) updates.description = String(req.body.description);
    if (req.body.active !== undefined) updates.active = Boolean(req.body.active);
    if (req.body.requiredDocuments !== undefined && Array.isArray(req.body.requiredDocuments)) updates.requiredDocuments = req.body.requiredDocuments.map(String).map((x) => x.trim()).filter(Boolean);
    const sop = await Sop.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true });
    if (!sop) return res.status(404).json({ error: "SOP not found." });
    await logActivity(req.user, "updated", "sop", sop.id);
    res.json({ sop });
  } catch (error) { next(error); }
});

app.get("/api/users", auth(adminRoles), async (req, res, next) => {
  try {
    const filter = req.user.role === "admin" ? { role: "staff" } : { role: { $in: ["admin", "staff"] } };
    const users = await User.find(filter).select("-passwordHash").sort({ name: 1 });
    const visits = await Visit.aggregate([{ $sort: { loginAt: -1 } }, { $group: { _id: "$user", loginAt: { $first: "$loginAt" } } }]);
    const lastLogin = new Map(visits.map((visit) => [String(visit._id), visit.loginAt]));
    res.json({ users: users.map((user) => ({ ...safeUser(user), lastLogin: lastLogin.get(String(user._id)) || null })) });
  } catch (error) { next(error); }
});
app.post("/api/users", auth(adminRoles), async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const role = req.user.role === "superadmin" && req.body.role === "admin" ? "admin" : "staff";
    const password = String(req.body.password || "");
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a name and a valid email address." });
    if (password.length < 12) return res.status(400).json({ error: "Temporary password must contain at least 12 characters." });
    const user = await User.create({ name, email, role, passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true });
    await logActivity(req.user, "created", "user", user.id, role);
    res.status(201).json({ user: safeUser(user) });
  } catch (error) { next(error); }
});
app.patch("/api/users/:id", auth(adminRoles), async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.role === "superadmin" || (req.user.role === "admin" && user.role !== "staff")) return res.status(404).json({ error: "Account not found." });
    if (req.body.active !== undefined) user.active = Boolean(req.body.active);
    if (req.body.name !== undefined) user.name = String(req.body.name).trim();
    await user.save();
    await logActivity(req.user, user.active ? "updated" : "deactivated", "user", user.id);
    res.json({ user: safeUser(user) });
  } catch (error) { next(error); }
});
app.get("/api/visits", auth(adminRoles), async (req, res, next) => {
  try { res.json({ visits: await Visit.find().sort({ loginAt: -1 }).limit(100).populate("user", "name email role") }); }
  catch (error) { next(error); }
});
app.get("/api/audit", auth(["superadmin"]), async (req, res, next) => {
  try { res.json({ logs: await AuditLog.find().sort({ createdAt: -1 }).limit(200).populate("actor", "name email role") }); }
  catch (error) { next(error); }
});
app.get("/api/reports/customers.xlsx", auth(adminRoles), async (req, res, next) => {
  try {
    const rows = await Customer.find().sort({ createdAt: -1 }).populate("assignedStaff", "name").lean();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Customers");
    sheet.columns = [
      { header: "Customer ID", key: "customerCode", width: 20 },
      { header: "Name", key: "name", width: 24 },
      { header: "Mobile", key: "mobile", width: 18 },
      { header: "Reason for visit", key: "reason", width: 32 },
      { header: "Date of visit", key: "visitedAt", width: 24 },
      { header: "Assigned staff", key: "staff", width: 22 },
    ];
    sheet.addRows(rows.map((customer) => ({
      customerCode: customer.customerCode,
      name: customer.name,
      mobile: customer.mobile,
      reason: customer.visits.at(-1)?.reason || "",
      visitedAt: customer.visits.at(-1)?.visitedAt || customer.createdAt,
      staff: customer.assignedStaff?.name || "",
    })));
    res.setHeader("Content-Disposition", 'attachment; filename="office-crm-customers.xlsx"');
    res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(Buffer.from(await workbook.xlsx.writeBuffer()));
  } catch (error) { next(error); }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}`),
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, allowedTypes.has(file.mimetype)),
});
app.get("/api/documents", auth(), async (req, res, next) => {
  try {
    let customerIds;
    if (req.user.role === "staff") customerIds = await Customer.find({ $or: [{ assignedStaff: req.user._id }, { createdBy: req.user._id }] }).distinct("_id");
    const filter = customerIds ? { customer: { $in: customerIds } } : {};
    const documents = await CustomerDocument.find(filter).sort({ createdAt: -1 }).populate("customer", "name customerCode").populate("uploadedBy", "name");
    res.json({ documents });
  } catch (error) { next(error); }
});
app.post("/api/customers/:id/documents", auth(), (req, res, next) => {
  upload.single("file")(req, res, async (uploadError) => {
    if (uploadError) return res.status(400).json({ error: uploadError.code === "LIMIT_FILE_SIZE" ? "Files must be 10 MB or smaller." : uploadError.message });
    if (!req.file) return res.status(400).json({ error: "Choose a PDF, JPG, or PNG file (maximum 10 MB)." });
    try {
      const handle = await fs.promises.open(req.file.path, "r");
      const signature = Buffer.alloc(8);
      try { await handle.read(signature, 0, signature.length, 0); }
      finally { await handle.close(); }
      const validContent = req.file.mimetype === "application/pdf"
        ? signature.subarray(0, 5).toString() === "%PDF-"
        : req.file.mimetype === "image/png"
          ? signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
          : signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
      if (!validContent) {
        await fs.promises.unlink(req.file.path);
        return res.status(400).json({ error: "File content does not match a valid PDF, JPG, or PNG." });
      }
      const customer = await Customer.findById(req.params.id);
      if (!customer || !canAccessCustomer(req.user, customer)) {
        await fs.promises.unlink(req.file.path);
        return res.status(customer ? 403 : 404).json({ error: customer ? "This customer is assigned to another staff member." : "Customer not found." });
      }
      const document = await CustomerDocument.create({
        customer: customer._id, task: req.body.task || null,
        originalName: path.basename(req.file.originalname).slice(0, 200),
        storedName: req.file.filename, mimeType: req.file.mimetype, size: req.file.size, uploadedBy: req.user._id,
      });
      await logActivity(req.user, "uploaded_document", "document", document.id, customer.customerCode);
      res.status(201).json({ document });
    } catch (error) {
      await fs.promises.unlink(req.file.path).catch(() => {});
      next(error);
    }
  });
});
app.get("/api/documents/:id/download", auth(), async (req, res, next) => {
  try {
    const document = await CustomerDocument.findById(req.params.id).populate("customer", "assignedStaff createdBy");
    if (!document) return res.status(404).json({ error: "Document not found." });
    if (!canAccessCustomer(req.user, document.customer)) return res.status(403).json({ error: "This customer is assigned to another staff member." });
    const filePath = path.join(uploadDir, document.storedName);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: "Stored file is missing." });
    res.download(filePath, document.originalName);
  } catch (error) { next(error); }
});

app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found." }));
const clientDist = path.resolve(__dirname, "..", "frontend", "dist");
if (fs.existsSync(path.join(clientDist, "index.html"))) {
  app.use(express.static(clientDist));
  app.get("*", (_req, res) => res.sendFile(path.join(clientDist, "index.html")));
}
app.use((error, _req, res, _next) => {
  if (error.code === 11000) return res.status(409).json({ error: "A record with that email already exists." });
  if (error.name === "ValidationError" || error.name === "CastError") return res.status(400).json({ error: error.message });
  console.error(error);
  res.status(500).json({ error: "An unexpected server error occurred." });
});

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error("Set JWT_SECRET to a random value of at least 32 characters.");
  if (!process.env.MONGODB_URI) throw new Error("Set MONGODB_URI before starting the CRM.");
  await mongoose.connect(process.env.MONGODB_URI);
  if (process.env.BOOTSTRAP_EMAIL && process.env.BOOTSTRAP_PASSWORD) {
    const email = process.env.BOOTSTRAP_EMAIL.trim().toLowerCase();
    const exists = await User.exists({ email });
    if (!exists) {
      if (process.env.BOOTSTRAP_PASSWORD.length < 12) throw new Error("BOOTSTRAP_PASSWORD must be at least 12 characters.");
      await User.create({
        name: process.env.BOOTSTRAP_NAME || "Super Admin", email, role: "superadmin",
        passwordHash: await bcrypt.hash(process.env.BOOTSTRAP_PASSWORD, 12),
        mustChangePassword: true,
      });
      console.log(`Created initial super admin: ${email}`);
    }
  }
  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
  app.listen(port, () => console.log(`Office CRM API listening on http://localhost:${port}`));
}
start().catch((error) => { console.error(error.message); process.exit(1); });
