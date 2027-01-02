# 🍽️ ReciLink

> A smart recipe recommendation and sharing platform — Final Year Project (FYP)

## 📌 About

ReciLink is a full-stack web and mobile application that allows users to:
- 🔍 Discover and explore recipes from a curated dataset
- 📤 Share their own recipes with the community
- 🔐 Register and log in securely with JWT authentication
- 🥥 See what they can cook from their pantry, with bilingual (Malay/English) ingredient normalisation, so "santan" matches "coconut milk"

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Backend API | FastAPI (Python) |
| Relational Database | PostgreSQL + SQLAlchemy (async) |
| Graph Database | Neo4j (for smart recommendations & concept linking) |
| Auth | JWT + bcrypt |
| Frontend Web | React.js + Vite |
| Frontend Mobile | React Native + Expo |

---

## 📁 Project Structure

```
recilink-app/
├── backend/              # FastAPI backend
│   ├── alembic/          # Database migration files        
│   ├── app/
│   │   ├── core/         # Security (JWT, bcrypt)
│   │   ├── db/           # Database session
│   │   ├── models/       # SQLAlchemy models
│   │   ├── routers/      # API route handlers
│   │   ├── schemas/      # Pydantic request/response schemas
│   │   └── main.py       # App entrypoint
│   ├── .env              # Environment variables (NOT uploaded)
│   ├── alembic.ini       # Alembic config
│   └── requirements.txt
├── frontend-web/         # React.js + Vite web app
├── frontend-mobile/      # React Native + Expo mobile app
└── README.md
```

---

## 🚀 Getting Started (Backend)

### Prerequisites
- Python 3.11+
- PostgreSQL 15+
- Node.js 18+
- Android Studio (optional, for Android emulator)

### 1. Clone the repo
```bash
git clone https://github.com/shahiraziz03/recilink-app.git
cd recilink-app
```

#### 2. Create and activate virtual environment
```bash
python -m venv .venv
.venv\Scripts\activate     # Windows
source .venv/bin/activate  # Mac/Linux
```

### 3. Install dependencies
```bash
pip install -r requirements.txt
```

### 4. Configure environment
Create a `.env` file in `backend/`:
```env
PROJECT_NAME="ReciLink API"
POSTGRES_SERVER=localhost
POSTGRES_PORT=5432
POSTGRES_USER=postgres
POSTGRES_PASSWORD=your_password
POSTGRES_DB=recilink
SECRET_KEY=your_generated_random_secure_key

# Neo4j Graph Config
NEO4J_URI=your_aura_db_uri
NEO4J_USERNAME=neo4j
NEO4J_PASSWORD=your_password
```
*Note: Generate a secure `SECRET_KEY` using: `python -c "import secrets; print(secrets.token_hex(32))"`*

#### 5. Create the database

Using terminal:
```bash
psql -U postgres
CREATE DATABASE recilink;
\q
```
Or use any PostgreSQL GUI (pgAdmin, DBeaver, TablePlus) to create a database named `recilink`.

#### 6. Run database migrations
```bash
python -m alembic upgrade head
```
This creates all SQL tables in your database automatically.

#### 7. Initialize & Seed Databases (PostgreSQL + Neo4j)

We utilize a dual-database setup (SQL + Graph). To ensure the records and graph nodes are in perfect sync:

* **Easy Mode (Unified Reset - Recommended):**
  Run this script once inside the `backend` folder to drop tables, recreate them, seed the baseline dataset, and automatically synchronize Neo4j:
  ```bash
  python reset_all.py
  ```
* **Manual Mode (Data Seeding & Graph Generation):**
  * SQL Seeding: The backend runs `seed_recipes.py` on startup automatically to seed baseline data.
  * Graph Seeding: Populate the Neo4j database from `dummy_recipes.json` by running the notebook located at `recilink-app/notebooks/recilinkdummy_graph.ipynb`.
* **Normalise ingredients (after seeding or importing recipes):**
  Maps raw ingredient text to canonical ingredients and rebuilds the ingredient co-occurrence graph used by Profile insights, grocery suggestions and pantry search. See [`backend/scripts/README.md`](backend/scripts/README.md#ingredient-normalisation).
  ```bash
  python scripts/normalize_ingredients.py --apply
  ```

#### 8. Start the server
```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Visit **http://localhost:8000/docs** for the interactive API docs.

---

### 🌐 Frontend Web

```bash
cd frontend-web
npm install
npm run dev
```

Visit **http://localhost:5173**

---

### 📱 Frontend Mobile

```bash
cd frontend-mobile
npm install
npm start          # Scan QR code with Expo Go on iPhone
```

Or for Android emulator (start emulator first):
```bash
# Run in a separate terminal
emulator -avd Pixel_6_API_35

# Then in another terminal
npm run android
```

#### ⚠️ iOS Physical Device Configuration
Before running on a physical iPhone, update `frontend-mobile/src/api/apiClient.ts`:
- Find `IOS_URL` and replace with your machine's local WiFi IP
- Windows: run `ipconfig` → IPv4 Address under Wi-Fi
- Mac: run `ifconfig` → inet address under en0

---

## 🔄 Database Migrations

Every time you change a model, run:
```bash
cd backend
.venv\Scripts\activate      # Windows
source .venv/bin/activate   # Mac/Linux
python -m alembic revision --autogenerate -m "describe_your_change"
python -m alembic upgrade head
```

---

## 📄 License

This project is for academic purposes (FYP).
