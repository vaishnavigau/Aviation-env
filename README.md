# ✈️ AviationEnv — Pilot Training & Aviation Decision-Making

[![OpenEnv](https://img.shields.io/badge/OpenEnv-compliant-blue)](https://openenv.dev)
[![HuggingFace Spaces](https://img.shields.io/badge/🤗-Spaces-yellow)](https://huggingface.co/spaces)
[![Python 3.11](https://img.shields.io/badge/Python-3.11-green)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688)](https://fastapi.tiangolo.com)

A real-world OpenEnv environment for training AI agents on **pilot decision-making tasks**. Agents must navigate pre-flight procedures, ATC communication protocols, and emergency response scenarios — tasks that real pilots train for extensively.

---

## ⚙️ Required Environment Variables

These three variables **must** be set before running `inference.py`:

| Variable | Description | Example |
|----------|-------------|---------|
| `API_BASE_URL` | LLM API base URL | `https://api.openai.com/v1` |
| `MODEL_NAME` | Model identifier | `gpt-4o-mini` |
| `HF_TOKEN` | Your Hugging Face / OpenAI API key | `sk-...` |

Optional:

| Variable | Description | Default |
|----------|-------------|---------|
| `ENV_URL` | Aviation environment URL | `http://localhost:7860` |

```bash
export API_BASE_URL=https://api.openai.com/v1
export MODEL_NAME=gpt-4o-mini
export HF_TOKEN=sk-...
export ENV_URL=http://localhost:7860   # optional
```

> **HF Spaces**: Set `API_BASE_URL`, `MODEL_NAME`, and `HF_TOKEN` as Space secrets in Settings → Variables and secrets.

---

## 🎯 Environment Description

AviationEnv simulates three core aviation competency areas that pilots must master:

| Domain | Real-World Analog | Why It Matters |
|--------|-------------------|----------------|
| Pre-flight checklist | FAA-mandated aircraft inspection | Missed items cause accidents |
| ATC communication | Radio phraseology standards | Miscommunication causes runway incursions |
| Emergency decisions | Engine failure procedures | Correct sequence saves lives |

This environment tests an agent's ability to follow **sequential procedures**, apply **domain-specific knowledge**, and make **time-critical decisions** with partial information — all hallmarks of real-world professional tasks.

---

## 📡 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/` | Environment info |
| `GET` | `/health` | Health check |
| `GET` | `/tasks` | List all tasks |
| `POST` | `/reset` | Start new episode |
| `POST` | `/step` | Execute action |
| `GET` | `/state` | Current state |
| `GET` | `/docs` | Interactive Swagger UI |

---

## 🔭 Observation Space

```json
{
  "task_id": "string",
  "scenario": "string — natural language situation description",
  "current_state": {
    "...": "task-specific state fields"
  },
  "available_actions": ["action1", "action2", "..."],
  "step_count": 0,
  "elapsed_time": 0.0,
  "hints": ["hint1", "hint2"]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `task_id` | string | Active task identifier |
| `scenario` | string | Human-readable situation description |
| `current_state` | object | Task-specific state (varies by task) |
| `available_actions` | array[string] | Suggested valid actions |
| `step_count` | int | Steps taken this episode |
| `elapsed_time` | float | Seconds since reset |
| `hints` | array[string] | Contextual guidance |

---

## ⚡ Action Space

```json
{
  "action_type": "checklist_item | radio_call | flight_decision",
  "value": "the_action_value",
  "reasoning": "optional agent reasoning"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `action_type` | string | Category: `checklist_item`, `radio_call`, `flight_decision` |
| `value` | string | The specific action to execute |
| `reasoning` | string | Optional — agent's reasoning (logged, not graded) |

---

## 🏆 Reward Space

```json
{
  "score": 0.0,
  "partial_credit": 0.0,
  "penalties": 0.0,
  "feedback": "human-readable feedback",
  "done": false
}
```

| Field | Range | Description |
|-------|-------|-------------|
| `score` | 0.0–1.0 | Net step reward after penalties |
| `partial_credit` | 0.0–1.0 | Credit before penalties |
| `penalties` | 0.0–0.15 | Penalty applied this step |
| `feedback` | string | Explanation of reward |
| `done` | bool | Episode complete flag |

---

## 📋 Tasks

### Task 1: Pre-Flight Checklist *(Easy)*

**Objective:** Complete a Cessna 172 pre-flight checklist in the correct sequential order.

**Checklist items (must be submitted in this order):**
```
fuel_check → oil_level → control_surfaces → pitot_tube → landing_gear →
flaps → instruments → radio → transponder → altimeter → fuel_selector → primer
```

**Reward function:**
- `+0.08` per correct sequential item
- `-0.05` for out-of-order items
- `-0.02` for repeated items
- Episode score = `correct_sequential / 12`

**Expected baseline score:** `0.72`

---

### Task 2: ATC Communication *(Medium)*

**Objective:** Respond to 5 ATC instructions with correct pilot readbacks.

**ATC Instructions:**
1. `"Cessna 172 N12345, taxi to runway 28L via Alpha"`
2. `"Cessna 172 N12345, hold short runway 28L"`
3. `"Cessna 172 N12345, cleared for takeoff runway 28L"`
4. `"Cessna 172 N12345, contact departure 124.4"`
5. `"Cessna 172 N12345, climb and maintain 3000"`

**Readback requirements:**
- Must include callsign `N12345` (+0.10)
- Must include instruction keywords (+0.10 × keyword_ratio)
- Missing callsign: -0.10 penalty
- Missing keywords: -0.05 penalty

**Expected baseline score:** `0.58`

---

### Task 3: Emergency Decision Making *(Hard)*

**Objective:** Make 5 correct sequential decisions during an engine failure emergency.

| # | Situation | Correct Action | Weight |
|---|-----------|----------------|--------|
| 1 | Engine failure detected | `carb_heat_on` | 0.15 |
| 2 | No recovery after carb heat | `declare_emergency_mayday` | 0.20 |
| 3 | Emergency declared — glide speed? | `65_knots` | 0.20 |
| 4 | At best glide — landing site? | `nearest_flat_field` | 0.20 |
| 5 | On final — restart attempt? | `fuel_selector_both_mixture_rich` | 0.25 |

**Partial credit:** Reasonable alternatives receive 50–90% credit.
**Dangerous penalty:** `continue_flight` at any point = -0.15.

**Expected baseline score:** `0.41`

---

## 📊 Baseline Scores

| Task | Difficulty | GPT-4o-mini Score |
|------|------------|-------------------|
| Pre-Flight Checklist | Easy | 0.7200 |
| ATC Communication | Medium | 0.5800 |
| Emergency Decision Making | Hard | 0.4100 |
| **Average** | — | **0.5700** |

---

## 🚀 Setup & Usage

### Local Development

```bash
# 1. Clone the repository
git clone https://huggingface.co/spaces/your-username/aviation-env
cd aviation-env

# 2. Install Python dependencies
pip install -r requirements.txt

# 3. Start the server
uvicorn server:app --host 0.0.0.0 --port 7860 --reload

# 4. Open the dashboard
open http://localhost:7860

# 5. View API docs
open http://localhost:7860/docs
```

### Docker

```bash
# Build
docker build -t aviation-env .

# Run
docker run -p 7860:7860 aviation-env

# With OpenAI key for inference
docker run -p 7860:7860 -e OPENAI_API_KEY=sk-... aviation-env
```

### Run Baseline Inference

```bash
export OPENAI_API_KEY=sk-...
export ENV_URL=http://localhost:7860
export MODEL=gpt-4o-mini

python inference.py
```

---

## 🔧 Example Usage (curl)

```bash
# List tasks
curl http://localhost:7860/tasks

# Reset for pre-flight checklist
curl -X POST http://localhost:7860/reset \
  -H "Content-Type: application/json" \
  -d '{"task_id": "preflight_checklist"}'

# Execute a checklist action
curl -X POST http://localhost:7860/step \
  -H "Content-Type: application/json" \
  -d '{"action_type": "checklist_item", "value": "fuel_check", "reasoning": "First item in sequence"}'

# Check state
curl http://localhost:7860/state
```

---

## 🐍 Python Client Example

```python
import requests

BASE = "http://localhost:7860"

# Reset
obs = requests.post(f"{BASE}/reset", json={"task_id": "preflight_checklist"}).json()
print(obs["scenario"])

# Step loop
for item in ["fuel_check", "oil_level", "control_surfaces"]:
    result = requests.post(f"{BASE}/step", json={
        "action_type": "checklist_item",
        "value": item,
        "reasoning": "Following checklist order"
    }).json()
    print(f"{item}: score={result['reward']['score']}, feedback={result['reward']['feedback']}")
    if result["done"]:
        break

# Final state
state = requests.get(f"{BASE}/state").json()
print(f"Episode score: {state['episode_score']}")
```

---

## ✅ OpenEnv Validation

```bash
# Install openenv CLI
pip install openenv

# Validate this environment
openenv validate --url http://localhost:7860

# Or validate the yaml
openenv validate openenv.yaml
```

---

## 🤗 Hugging Face Spaces Deployment

This environment is deployed as a Docker Space on Hugging Face:

1. The `Dockerfile` builds the React frontend and Python backend
2. FastAPI serves both the API (`/reset`, `/step`, `/state`) and the React dashboard
3. Port `7860` is used (HF Spaces requirement)
4. The Space is tagged with `openenv` for discoverability

---

## 📁 File Structure

```
aviation-env/
├── environment.py      # Core OpenEnv environment (Pydantic models + logic)
├── server.py           # FastAPI REST API server
├── inference.py        # Baseline inference script (OpenAI client)
├── openenv.yaml        # OpenEnv metadata specification
├── Dockerfile          # Multi-stage Docker build
├── requirements.txt    # Python dependencies
├── README.md           # This file
├── src/
│   └── pages/
│       └── index.tsx   # React cockpit dashboard UI
└── package.json        # Node.js dependencies
```

---

## 📜 License

MIT License — free to use, modify, and distribute.
