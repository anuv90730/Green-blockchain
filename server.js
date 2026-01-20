require("dotenv").config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const session = require("express-session");
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcryptjs");

// ---- Web3 import (robust for different versions) ----
let Web3pkg = require("web3");
const Web3 = Web3pkg && Web3pkg.default ? Web3pkg.default : Web3pkg;
const web3 = new Web3(process.env.WEB3_PROVIDER || "http://127.0.0.1:8545");

let accounts = [];

async function loadAccounts() {
  try {
    accounts = await web3.eth.getAccounts();
    console.log("Loaded accounts:", accounts);
  } catch (err) {
    console.error("Error loading accounts:", err);
  }
}
loadAccounts();

// ---- Make BigInt JSON-safe globally (small helper fallback) ----
if (typeof BigInt !== "undefined" && !BigInt.prototype.toJSON) {
  BigInt.prototype.toJSON = function () {
    return this.toString();
  };
}

// ----------------------------------------------------------------------------
// EXPRESS SETUP
// ----------------------------------------------------------------------------
const app = express();

app.use(express.json()); // parse JSON bodies
app.use(express.urlencoded({ extended: true })); // parse URL-encoded bodies

app.get("/", (req, res) => {
  res.send("Green Blockchain Server is Running 🚀");
});
app.get("/api/test", (req, res) => res.send("Backend OK"));

app.use(
  cors({
    origin: ["http://localhost:3000", "http://localhost:5173"],
    credentials: true,
  })
);

// session config - explicit cookie settings for localhost
app.use(
  session({
    secret: process.env.SESSION_SECRET || "supersecretkey",
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 86400000,
      httpOnly: true,
      secure: false, // MUST be false for local http
      sameSite: "lax",
    },
  })
);

// =========================
//  ACCOUNTS ENDPOINT
// =========================
app.get("/api/accounts", async (req, res) => {
  try {
    const accounts = await web3.eth.getAccounts();
    res.json({ accounts });
  } catch (err) {
    res
      .status(500)
      .json({ error: "Unable to fetch accounts", detail: err.message });
  }
});

app.get("/api/check-session", (req, res) => {
  if (!req.session || !req.session.username) {
    return res.status(401).json({ loggedIn: false });
  }

  res.json({
    loggedIn: true,
    username: req.session.username,
    role: req.session.role,
    department: req.session.department,
  });
});

// ----------------------------------------------------------------------------
// DATABASE SETUP (SQLite) with WAL + busy timeout
// ----------------------------------------------------------------------------
const DB_PATH = "./greenchain.db";
const db = new sqlite3.Database(
  DB_PATH,
  sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE,
  (err) => {
    if (err) {
      console.error("Failed to open DB:", err);
    } else {
      console.log("Opened DB:", DB_PATH);
    }
  }
);

// Enable WAL and busy timeout to reduce SQLITE_BUSY
db.serialize(() => {
  db.run("PRAGMA journal_mode = WAL;");
  db.run("PRAGMA busy_timeout = 5000;");
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT,
    role TEXT DEFAULT 'user',
    department TEXT DEFAULT 'General'
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER,
    filename TEXT,
    originalName TEXT,
    groupName TEXT,
    fileHash TEXT,
    blockchainHash TEXT,
    txHash TEXT,
    blockNumber INTEGER,
    timestamp INTEGER
  )`);
});

// TEMP ROUTE TO CREATE ADMIN (run once)
app.get("/create-admin", async (req, res) => {
  try {
    const hashed = await bcrypt.hash("admin123", 10);
    db.run(
      "INSERT OR IGNORE INTO users (username, password, role, department) VALUES (?, ?, ?, ?)",
      ["admin", hashed, "admin", "Admin"],
      (err) => {
        if (err) return res.status(500).send("Error: " + err.message);
        res.send("Admin created successfully");
      }
    );
  } catch (e) {
    res.status(500).send("Error: " + e.message);
  }
});

// ----------------------------------------------------------------------------
// BLOCKCHAIN SETUP
// ----------------------------------------------------------------------------
const CONTRACT_ADDRESS =
  process.env.CONTRACT_ADDRESS || "0x5FbDB2315678afecb367f032d93F642f64180aa3";

let CONTRACT_ABI;
try {
  // prefer artifact if present
  CONTRACT_ABI =
    require("./eth/artifacts/contracts/FileRegistry.sol/FileRegistry.json").abi;
} catch (e) {
  console.warn(
    "Could not load artifact ABI, falling back to inline ABI if provided."
  );
  // fallback: inline ABI (if you kept it in code earlier)
  CONTRACT_ABI = [
    {
      anonymous: false,
      inputs: [
        {
          indexed: true,
          internalType: "uint256",
          name: "id",
          type: "uint256",
        },
        {
          indexed: false,
          internalType: "string",
          name: "group",
          type: "string",
        },
        {
          indexed: false,
          internalType: "string",
          name: "fileName",
          type: "string",
        },
        {
          indexed: false,
          internalType: "bytes32",
          name: "fileHash",
          type: "bytes32",
        },
        {
          indexed: true,
          internalType: "address",
          name: "uploader",
          type: "address",
        },
        {
          indexed: false,
          internalType: "uint256",
          name: "timestamp",
          type: "uint256",
        },
      ],
      name: "FileRegistered",
      type: "event",
    },
    {
      inputs: [
        {
          internalType: "string",
          name: "group",
          type: "string",
        },
        {
          internalType: "string",
          name: "fileName",
          type: "string",
        },
      ],
      name: "getFileHash",
      outputs: [
        {
          internalType: "bytes32",
          name: "",
          type: "bytes32",
        },
      ],
      stateMutability: "view",
      type: "function",
    },
    {
      inputs: [
        {
          internalType: "string",
          name: "group",
          type: "string",
        },
      ],
      name: "getGroupCount",
      outputs: [
        {
          internalType: "uint256",
          name: "",
          type: "uint256",
        },
      ],
      stateMutability: "view",
      type: "function",
    },
    {
      inputs: [
        {
          internalType: "string",
          name: "group",
          type: "string",
        },
        {
          internalType: "uint256",
          name: "index",
          type: "uint256",
        },
      ],
      name: "getGroupRecordByIndex",
      outputs: [
        {
          components: [
            {
              internalType: "uint256",
              name: "id",
              type: "uint256",
            },
            {
              internalType: "string",
              name: "group",
              type: "string",
            },
            {
              internalType: "string",
              name: "fileName",
              type: "string",
            },
            {
              internalType: "bytes32",
              name: "fileHash",
              type: "bytes32",
            },
            {
              internalType: "address",
              name: "uploader",
              type: "address",
            },
            {
              internalType: "uint256",
              name: "timestamp",
              type: "uint256",
            },
          ],
          internalType: "struct FileRegistry.FileRecord",
          name: "",
          type: "tuple",
        },
      ],
      stateMutability: "view",
      type: "function",
    },
    {
      inputs: [
        {
          internalType: "string",
          name: "group",
          type: "string",
        },
        {
          internalType: "string",
          name: "fileName",
          type: "string",
        },
        {
          internalType: "bytes32",
          name: "fileHash",
          type: "bytes32",
        },
      ],
      name: "registerFile",
      outputs: [
        {
          internalType: "uint256",
          name: "",
          type: "uint256",
        },
      ],
      stateMutability: "nonpayable",
      type: "function",
    },
    {
      inputs: [],
      name: "total",
      outputs: [
        {
          internalType: "uint256",
          name: "",
          type: "uint256",
        },
      ],
      stateMutability: "view",
      type: "function",
    },
  ];
}

const registry = new web3.eth.Contract(CONTRACT_ABI, CONTRACT_ADDRESS);
(async () => {
  try {
    const total = await registry.methods.total().call();
    console.log("Total files in registry:", total);
  } catch (err) {
    console.error("Contract not found / ABI mismatch:", err);
  }
})();
// ----------------------------------------------------------------------------
// LOAD PRIVATE KEYS -> ACCOUNTS (robust)
// ----------------------------------------------------------------------------
const privateKeys = [
  process.env.PRIVATE_KEY_0,
  process.env.PRIVATE_KEY_1,
  process.env.PRIVATE_KEY_2,
].filter(Boolean);

console.log("Loaded from .env (private keys count):", privateKeys.length);

privateKeys.forEach((pk, i) => {
  try {
    const key = pk.startsWith("0x") ? pk : "0x" + pk;
    const acct = web3.eth.accounts.privateKeyToAccount(key);
    web3.eth.accounts.wallet.add(acct.privateKey);
    accounts.push(acct.address);
    console.log(`Account ${i} loaded:`, acct.address);
  } catch (err) {
    console.error(`Failed to load account ${i}:`, err.message);
  }
});

async function loadAccounts() {
  try {
    if (accounts.length === 0) {
      const nodeAccs = await web3.eth.getAccounts();
      console.log("Loaded node accounts:", nodeAccs);
      accounts.push(...nodeAccs);
    }
  } catch (e) {
    console.warn("Could not load node accounts:", e.message || e);
  }
}

loadAccounts(); // call at startup

console.log("Final accounts array:", accounts);

// ----------------------------------------------------------------------------
// GROUPS
// ----------------------------------------------------------------------------
const ALLOWED_GROUPS = [
  "Academic",
  "Finance",
  "Legal",
  "HR",
  "Sports",
  "Cultural",
  "Technical",
  "Library",
  "Admin",
];
app.get("/api/groups", (req, res) => res.json(ALLOWED_GROUPS));

// ----------------------------------------------------------------------------
// AES ENCRYPTION SETUP
// ----------------------------------------------------------------------------
if (!fs.existsSync("uploads")) fs.mkdirSync("uploads");
const upload = multer({ dest: "uploads/" });
if (!fs.existsSync("encrypted")) fs.mkdirSync("encrypted");

const KEY_FILE = path.join(__dirname, "aes_key.json");
let ENC_KEY, IV;
if (fs.existsSync(KEY_FILE)) {
  const data = JSON.parse(fs.readFileSync(KEY_FILE));
  ENC_KEY = Buffer.from(data.key, "hex");
  IV = Buffer.from(data.iv, "hex");
} else {
  ENC_KEY = crypto.randomBytes(32);
  IV = crypto.randomBytes(16);
  fs.writeFileSync(
    KEY_FILE,
    JSON.stringify({ key: ENC_KEY.toString("hex"), iv: IV.toString("hex") })
  );
}

function encrypt(buffer) {
  const cipher = crypto.createCipheriv("aes-256-cbc", ENC_KEY, IV);
  return Buffer.concat([IV, cipher.update(buffer), cipher.final()]);
}
function decrypt(buffer) {
  const fileIV = buffer.slice(0, 16);
  const content = buffer.slice(16);
  const decipher = crypto.createDecipheriv("aes-256-cbc", ENC_KEY, fileIV);
  return Buffer.concat([decipher.update(content), decipher.final()]);
}

// ----------------------------------------------------------------------------
// AUTH: register / login (bcrypt + session)
// ----------------------------------------------------------------------------
app.post("/api/register", async (req, res) => {
  try {
    const {
      username,
      password,
      role = "user",
      department = "General",
    } = req.body;
    if (!username || !password)
      return res.status(400).json({ error: "Missing fields" });
    const hashed = await bcrypt.hash(password, 10);
    db.run(
      `INSERT INTO users(username, password, role, department) VALUES (?,?,?,?)`,
      [username, hashed, role, department],
      function (err) {
        if (err) return res.status(400).json({ error: "User exists" });
        res.json({ success: true });
      }
    );
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  db.get(
    `SELECT * FROM users WHERE username=?`,
    [username],
    async (err, user) => {
      if (!user) return res.status(401).json({ error: "Invalid credentials" });
      const match = await bcrypt.compare(password, user.password);
      if (!match) return res.status(401).json({ error: "Invalid credentials" });

      // session fields (added username)
      req.session.userId = user.id;
      req.session.username = user.username; // <-- ADD THIS LINE
      req.session.role = user.role;
      req.session.department = user.department;

      res.json({ success: true, role: user.role, department: user.department });
    }
  );
});

function auth(req, res, next) {
  if (!req.session.userId)
    return res.status(403).json({ error: "Not logged in" });
  next();
}

// ----------------------------------------------------------------------------
// UPLOAD → ENCRYPT → SAVE → ANCHOR ON CHAIN
// ----------------------------------------------------------------------------
web3.eth.getAccounts().then((ac) => console.log("ACCOUNTS:", ac));

app.post("/api/upload", auth, upload.single("file"), async (req, res) => {
  try {
    const { group } = req.body;
    const index = Number(req.body.accountIndex) || 0;

    if (!ALLOWED_GROUPS.includes(group)) {
      return res.status(400).json({ error: "Invalid group" });
    }

    if (req.session.role !== "admin" && req.session.department !== group) {
      return res
        .status(403)
        .json({ error: "Access denied: not your department" });
    }

    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    // Ensure accounts loaded
    if (!accounts || accounts.length === 0) {
      await loadAccounts();
    }

    const sender = accounts[index];

    if (!sender) {
      return res
        .status(400)
        .json({ error: "Invalid account index or accounts not loaded" });
    }

    console.log("Using sender:", sender);

    // Clean filename
    const safeFileName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");

    // Read & encrypt
    const raw = fs.readFileSync(req.file.path);
    const encrypted = encrypt(raw);

    const encryptedPath = path.join("encrypted", req.file.filename);
    fs.writeFileSync(encryptedPath, encrypted);

    // SHA-256 hash
    const hashHex = crypto.createHash("sha256").update(raw).digest("hex");
    const fileHash = "0x" + hashHex.padStart(64, "0");

    console.log("Local file hash:", fileHash);

    // Send transaction
    const tx = await registry.methods
      .registerFile(group, safeFileName, fileHash)
      .send({ from: sender, gas: 500000 });

    console.log("TX:", tx.transactionHash);

    const receipt = await web3.eth.getTransactionReceipt(tx.transactionHash);

    // Save in DB
    db.run(
      `INSERT INTO files(userId, filename, originalName, groupName, fileHash, blockchainHash, txHash, blockNumber, timestamp)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        req.session.userId,
        req.file.filename,
        req.file.originalname,
        group,
        fileHash,
        fileHash,
        tx.transactionHash,
        receipt.blockNumber,
        Date.now(),
      ]
    );

    res.json({
      success: true,
      fileHash,
      txHash: tx.transactionHash,
      block: receipt.blockNumber,
    });
  } catch (err) {
    console.error("Upload Error:", err);
    res.status(500).json({ error: "Upload Failed", detail: err.message });
  }
});

// ----------------------------------------------------------------------------
// HELPER: try to get on-chain hash (calls contract, with fallback to events)
// ----------------------------------------------------------------------------
async function getOnChainHashWithFallback(group, fileName, blockNumber) {
  // try direct call
  try {
    const ch = await registry.methods.getFileHash(group, fileName).call();
    if (
      ch &&
      ch !==
        "0x0000000000000000000000000000000000000000000000000000000000000000"
    )
      return ch;
  } catch (e) {
    // ignore and fallback
  }

  // fallback to events if blockNumber is provided
  if (typeof blockNumber === "number" && blockNumber >= 0) {
    try {
      const events = await registry.getPastEvents("FileRegistered", {
        fromBlock: blockNumber,
        toBlock: blockNumber,
      });
      return events[0]?.returnValues?.fileHash || null;
    } catch (e) {
      // ignore
    }
  }
  return null;
}

// ----------------------------------------------------------------------------
// VERIFY ROUTE
// ----------------------------------------------------------------------------
app.post("/verify", auth, async (req, res) => {
  try {
    const { group, fileName } = req.body;
    if (!group || !fileName) return res.status(400).json({ error: "Missing parameters" });

    // Check local file
    const fileRecord = await db.get(
      `SELECT * FROM files WHERE fileName = ? AND groupName = ?`,
      [fileName, group]
    );

    if (!fileRecord) return res.status(404).json({ error: "File not found in DB" });

    const localPath = path.join("encrypted", fileRecord.filename);
    if (!fs.existsSync(localPath)) return res.status(404).json({ error: "File not found locally" });

    const localData = fs.readFileSync(localPath);
    const localHash = "0x" + crypto.createHash("sha256").update(localData).digest("hex");

    // Chain hash from contract
    const chainHash = await registry.methods.getFileHash(group, fileName).call();

    const verified = localHash === fileRecord.fileHash && localHash === chainHash;

    res.json({
      filename: fileName,
      verified,
      localHash,
      dbHash: fileRecord.fileHash,
      chainHash,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Verification failed", detail: err.message });
  }
});


// ----------------------------------------------------------------------------
// FETCH FILES FOR USER
// ----------------------------------------------------------------------------
app.get("/api/myfiles", auth, (req, res) => {
  db.all(
    `SELECT * FROM files WHERE userId=? ORDER BY id DESC`,
    [req.session.userId],
    (err, rows) => {
      if (err) {
        console.error("DB read all error:", err.message);
        return res.status(500).json({ error: err.message });
      }
      res.json(rows || []);
    }
  );
});

// ----------------------------------------------------------------------------
// LOGOUT
// ----------------------------------------------------------------------------
app.post("/api/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error("Session destroy error:", err.message);
      return res.status(500).json({ error: "Logout failed" });
    }
    res.clearCookie("connect.sid");
    res.json({ success: true });
  });
});

// ----------------------------------------------------------------------------
// DOWNLOAD (DECRYPT)
// returns decrypted file stream
// ----------------------------------------------------------------------------
app.get("/api/download/:id", auth, (req, res) => {
  db.get(
    `SELECT filename, originalName FROM files WHERE id=?`,
    [req.params.id],
    (err, row) => {
      if (err) {
        console.error("Download DB error:", err.message);
        return res.status(500).json({ error: err.message });
      }
      if (!row) return res.status(404).json({ error: "Not found" });
      const encPath = path.join("encrypted", row.filename);
      if (!fs.existsSync(encPath))
        return res.status(404).json({ error: "Encrypted file missing" });
      const enc = fs.readFileSync(encPath);
      const dec = decrypt(enc);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${row.originalName || row.filename}"`
      );
      res.send(dec);
    }
  );
});

// ----------------------------------------------------------------------------
// START SERVER
// ----------------------------------------------------------------------------
const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(`Server running on ${port}`);
  console.log("Currently loaded accounts:", accounts);
  console.log("Make sure your Hardhat node is running (npx hardhat node).");
});
