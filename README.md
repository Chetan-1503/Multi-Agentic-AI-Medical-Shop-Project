#  Multi-Agentic AI Medical Shop

A full-stack **AI-powered pharmacy management system** built with a multi-agent architecture. The system handles medicine ordering, prescription validation via OCR, inventory management, automated refill scheduling, and real-time SMS notifications — all orchestrated by specialized AI agents and an LLM-driven chat interface.

---

##  Features

-  **Multi-Agent Orchestration** — Dedicated agents for Orders, Inventory, and Payments, coordinated by a central `AgentOrchestrator`
-  **Prescription Check** — OCR check of the medicine name, strength, doctor and date using Tesseract.js
-  **AI Chat Interface** — Conversational medicine ordering powered by OpenAI GPT
-  **Auto Refill Service** — SMS reminders when a customer's medicine is about to run out
-  **Inventory Management** — Stock is checked and reduced in one database transaction, so it cannot be oversold
-  **SMS Notifications** — Order confirmations and refill alerts via Twilio
-  **Observability** — Full trace and span logging via Langfuse for agent activity monitoring
-  **NLP Service** — Understands misspelled medicine names, and asks before using a guess

---

##  Architecture

```
┌─────────────────────────────────────────────┐
│                 Frontend (HTML/CSS)         │
│         public/index.html + styles.css      │
└──────────────────────┬──────────────────────┘
                       │ REST API
┌──────────────────────▼──────────────────────┐
│              Express Server (server.js)     │
│  ┌──────────┐  ┌────────────┐  ┌─────────┐  │
│  │NLP Svc   │  │LLM Service │  │Auto     │  │
│  │          │  │(OpenAI)    │  │Refill   │  │
│  └──────────┘  └────────────┘  └─────────┘  │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│           Agent Orchestrator (agents/)      │
│  ┌────────────┐ ┌───────────┐ ┌──────────┐  │
│  │OrderAgent  │ │Inventory  │ │Payment   │  │
│  │            │ │Agent      │ │Agent     │  │
│  └────────────┘ └───────────┘ └──────────┘  │
└──────────────────────┬──────────────────────┘
                       │
        ┌──────────────┴──────────────┐
        │        MySQL Database       │
        │  + Langfuse Observability   │
        └─────────────────────────────┘
```

---

##  Project Structure

```
Multi-Agentic-AI-Medical-Shop-Project/
├── agents/
│   ├── index.js               # AgentOrchestrator: runs the agents in order
│   ├── orderAgent.js          # Checks the order details
│   ├── inventoryAgent.js      # Finds the medicine, checks stock, expiry and prescription
│   └── paymentAgent.js        # Handles UPI and COD
├── config/
│   ├── database.js            # MySQL connection, creates and upgrades tables
│   └── observability.js       # Langfuse tracing
├── database/
│   └── schema.sql             # Tables and sample medicines
├── services/
│   ├── autoRefillService.js   # Refill reminders and purchase patterns
│   ├── llmService.js          # OpenAI chat and medicine matching
│   ├── nlpService.js          # Medicine names, typos and quantities
│   ├── ocrService.js          # Reads text from images
│   ├── orderStore.js          # Saves orders and reduces stock
│   ├── prescriptionStore.js   # Remembers checked prescriptions
│   └── smsService.js          # Twilio SMS
├── public/                    # Web page and avatar video
├── test/                      # Automated tests
├── prescriptionValidator.js   # Prescription rules
├── server.js                  # Express server and API routes
├── test-refill.js             # Refill demo, sends no SMS
├── eng.traineddata            # English OCR data
└── .env.example               # Settings to copy into .env
```

---

##  Prerequisites

- [Node.js](https://nodejs.org/) v20+
- MySQL 8 or MariaDB
- [OpenAI API Key](https://platform.openai.com/) (optional)
- [Twilio Account](https://www.twilio.com/) (for SMS — optional)
- [Langfuse Account](https://langfuse.com/) (for observability — optional)

---

##  Installation

1. **Clone the repository and install packages**
   ```bash
   git clone https://github.com/Chetan-1503/Multi-Agentic-AI-Medical-Shop-Project.git
   cd Multi-Agentic-AI-Medical-Shop-Project
   npm install
   ```

2. **Create the database** (tables and sample medicines)
   ```bash
   mysql -u root -p < database/schema.sql
   ```
   In PowerShell, use: `cmd /c "mysql -u root -p < database\schema.sql"`

3. **Create your settings file**
   ```bash
   cp .env.example .env
   ```
   Set `DB_PASSWORD`, and `ADMIN_API_KEY` if you want the staff routes. OpenAI, Twilio, Langfuse and UPI are optional: the app works without them.

   > **Never commit your `.env` file.**

4. **Start the app** and open `http://localhost:3000`
   ```bash
   npm start
   ```

---

##  Key API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET`  | `/api/medicines` | List medicines |
| `POST` | `/api/check-stock` | Stock and price of one medicine |
| `POST` | `/api/process-message` | Understand a chat message |
| `POST` | `/api/chat-assistant` | Chat with the AI assistant |
| `POST` | `/api/scan-medicine` | Find a medicine from a photo of its label |
| `POST` | `/api/validate-prescription` | Check a prescription image, returns a `prescriptionId` |
| `POST` | `/api/create-order` | Place an order through the agents |

**Staff routes** need the `x-admin-key` header with your `ADMIN_API_KEY`:

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET`  | `/api/sales-report` | Last 100 orders |
| `GET`  | `/api/order-trace/:orderId` | What each agent decided |
| `POST` | `/api/admin/orders/:orderId/paid` | Mark an order as paid |
| `PUT`  | `/api/medicines/:id/refill-frequency` | Set the refill frequency |
| `GET`  | `/api/refill-stats` | Reminder totals |
| `GET`  | `/api/customer/:phone/patterns` | Purchase patterns |
| `GET`  | `/api/customer/:phone/refill-schedule` | Next expected refills |
| `GET`  | `/api/customer/:phone/refill-history` | Reminders sent |
| `POST` | `/api/refill/:id/respond` | Mark a reminder as answered |
| `GET`  | `/api/admin/upcoming-refills` | Customers due for a refill |
| `POST` | `/api/admin/trigger-refill-check` | Send due reminders now |
| `POST` | `/api/admin/toggle-refill-service` | Turn reminders on or off |

---

##  Agent Flow

1. **OrderAgent** checks the order details.
2. **InventoryAgent** finds the medicine and checks stock, expiry date and prescription.
3. **PaymentAgent** sets up UPI or COD. Orders stay `pending` until staff mark them paid.

The price always comes from the database, never from the browser. Each step can be traced in Langfuse.

---

##  Prescription Check

The image is read with **Tesseract.js OCR**. It is accepted only if it shows:
- the full medicine name (a similar name is not enough)
- the same strength, if one is written next to the name
- a doctor or clinic, and a date

Each accepted prescription works for one order, within one hour.

> This is a demo check. It cannot detect a forged prescription, so a pharmacist must verify it before any medicine is supplied.

---

##  Testing

```bash
npm test               # all tests
node test-refill.js    # sample reminder, sends no SMS
```

The API tests create and delete their own `medical_shop_test` database. They are skipped if MySQL is not running.

---

##  Dependencies

| Package | Purpose |
|---------|---------|
| `express` | Web server and API |
| `mysql2` | MySQL database |
| `openai` | Chat and medicine matching |
| `tesseract.js` | OCR |
| `natural`, `fuzzball` | Spelling and sound matching for medicine names |
| `multer` | Image upload |
| `qrcode` | UPI QR code |
| `twilio` | SMS |
| `langfuse` | Agent tracing |
| `dotenv` | Settings from `.env` |

---

##  Security Notes

- `.env` is ignored by Git. If a key was ever committed, replace it.
- Staff routes stay off until `ADMIN_API_KEY` is set.
- Uploaded images are kept in memory only and never saved.
- This is a learning project. Before real use it needs user accounts, HTTPS, rate limiting and a payment gateway.

---

##  Roadmap

- [ ] Add role-based authentication (admin vs patient)
- [ ] Build a dedicated admin dashboard for inventory management
- [ ] Add support for multiple pharmacy branches
- [ ] Integrate payment gateway (Stripe / Razorpay)
- [ ] Add Docker support for easy deployment
- [ ] Expand OCR to support Hindi/regional language prescriptions

---

##  License

MIT License.

---

##  Author

Built with ❤️ as a multi-agentic AI system for modern pharmacy automation.
