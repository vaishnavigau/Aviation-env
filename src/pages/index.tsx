import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Plane, Radio, AlertTriangle, CheckSquare, Activity, RefreshCw, Play,
  Zap, Terminal, ChevronRight, Wifi, WifiOff, Clock, Target,
  Bot, StopCircle, BarChart3,
} from 'lucide-react';

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

interface Observation {
  task_id: string;
  scenario: string;
  current_state: Record<string, unknown>;
  available_actions: string[];
  step_count: number;
  max_steps: number;
  hints: string[];
}

interface RewardData {
  score: number;
  partial_credit: number;
  penalties: number;
  feedback: string;
  done: boolean;
}

interface StepResult {
  observation: Observation;
  reward: RewardData;
  done: boolean;
  info: Record<string, unknown>;
}

interface StepHistoryEntry {
  step: number;
  action: string;
  score: number;
  feedback: string;
}

interface EnvState {
  task_id: string;
  task_name: string;
  step_count: number;
  max_steps: number;
  done: boolean;
  episode_score: number;
  best_score: number;
  total_episodes: number;
  elapsed_time: number;
  step_history: StepHistoryEntry[];
}

interface Task {
  task_id: string;
  name: string;
  difficulty: 'easy' | 'medium' | 'hard';
  max_steps: number;
  description: string;
}

type InferenceEvent =
  | { type: 'task_start'; task_id: string; model: string }
  | { type: 'step'; task_id: string; step: number; action: string; score: number; feedback: string; done: boolean }
  | { type: 'task_done'; task_id: string; score: number }
  | { type: 'error'; task_id: string; step?: number; message: string }
  | { type: 'summary'; scores: Record<string, number>; average: number; model: string };

// ─────────────────────────────────────────────
// Mock / static data
// ─────────────────────────────────────────────

const MOCK_TASKS: Task[] = [
  { task_id: 'preflight_checklist', name: 'Pre-Flight Checklist', difficulty: 'easy', max_steps: 20, description: 'Complete a Cessna 172 pre-flight checklist in correct sequential order' },
  { task_id: 'atc_communication', name: 'ATC Communication', difficulty: 'medium', max_steps: 15, description: 'Respond to 5 ATC instructions with correct pilot readbacks' },
  { task_id: 'emergency_diagnosis', name: 'Emergency Decision Making', difficulty: 'hard', max_steps: 25, description: 'Make correct sequential decisions during engine failure emergency' },
];

const MOCK_OBS: Observation = {
  task_id: 'preflight_checklist',
  scenario: 'Cessna 172 pre-flight inspection. Complete all 12 checklist items in the correct sequence before flight.',
  current_state: { completed_items: [], next_expected: 'fuel_check', progress: '0/12' },
  available_actions: ['fuel_check', 'oil_level', 'control_surfaces'],
  step_count: 0,
  max_steps: 20,
  hints: ['Next item: fuel_check', 'Complete items in order shown'],
};

const MOCK_STATE: EnvState = {
  task_id: 'preflight_checklist',
  task_name: 'Pre-Flight Checklist',
  step_count: 0,
  max_steps: 20,
  done: false,
  episode_score: 0,
  best_score: 0,
  total_episodes: 0,
  elapsed_time: 0,
  step_history: [],
};

const BASELINE_SCORES = [
  { id: 'preflight_checklist', label: 'Preflight', score: 0.72 },
  { id: 'atc_communication',   label: 'ATC Comms', score: 0.58 },
  { id: 'emergency_diagnosis', label: 'Emergency', score: 0.41 },
];

const DIFFICULTY_COLORS = {
  easy:   'text-green-400 border-green-400/40 bg-green-400/10',
  medium: 'text-amber-400 border-amber-400/40 bg-amber-400/10',
  hard:   'text-red-400   border-red-400/40   bg-red-400/10',
};

const TASK_ICONS = {
  preflight_checklist: CheckSquare,
  atc_communication:   Radio,
  emergency_diagnosis: AlertTriangle,
};

const MODELS = [
  { id: 'simulate',    label: 'Simulate',      free: true,  desc: 'No API key needed' },
  { id: 'gpt-5-mini',  label: 'GPT-5 Mini',    free: false, desc: 'Balanced cost/perf' },
  { id: 'gpt-5',       label: 'GPT-5',         free: false, desc: 'Flagship' },
  { id: 'gpt-5-nano',  label: 'GPT-5 Nano',    free: false, desc: 'Ultra fast' },
  { id: 'gpt-4.1',     label: 'GPT-4.1',       free: false, desc: 'Reliable production' },
];

// ─────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────

function ScoreBar({ value, max = 1, color = '#f59e0b' }: { value: number; max?: number; color?: string }) {
  const pct = Math.min(100, (value / max) * 100);
  return (
    <div className="relative h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
      <div className="absolute inset-y-0 left-0 rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function CircleScore({ score }: { score: number }) {
  const r = 44;
  const circ = 2 * Math.PI * r;
  const color = score >= 0.7 ? '#22c55e' : score >= 0.4 ? '#f59e0b' : '#ef4444';
  return (
    <div className="relative flex items-center justify-center w-28 h-28">
      <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="8"
          strokeDasharray={`${circ * score} ${circ}`} strokeLinecap="round"
          style={{ transition: 'stroke-dasharray 0.7s ease, stroke 0.5s ease' }} />
      </svg>
      <div className="flex flex-col items-center">
        <span className="font-mono text-2xl font-bold" style={{ color }}>{(score * 100).toFixed(0)}</span>
        <span className="text-xs text-white/40 font-mono">/ 100</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// Main Dashboard
// ─────────────────────────────────────────────

export default function AviationDashboard() {
  // ── Env state ──────────────────────────────
  const [tasks]          = useState<Task[]>(MOCK_TASKS);
  const [selectedTask, setSelectedTask] = useState('preflight_checklist');
  const [observation, setObservation]   = useState<Observation>(MOCK_OBS);
  const [envState, setEnvState]         = useState<EnvState>(MOCK_STATE);
  const [stepHistory, setStepHistory]   = useState<StepHistoryEntry[]>([]);
  const [lastReward, setLastReward]     = useState<RewardData | null>(null);
  const [customAction, setCustomAction] = useState('');
  const [isLoading, setIsLoading]       = useState(false);
  const [episodeActive, setEpisodeActive] = useState(false);
  const [log, setLog] = useState<string[]>([
    '[SYSTEM] AviationEnv dashboard initialized',
    '[SYSTEM] Connect to API or use mock mode',
  ]);

  // ── Connection ─────────────────────────────
  const [isConnected, setIsConnected]         = useState(false);
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null);

  // ── Inference state ────────────────────────
  const [activeTab, setActiveTab]           = useState<'env' | 'inference'>('env');
  const [inferenceModel, setInferenceModel] = useState('simulate');
  const [inferenceRunning, setInferenceRunning] = useState(false);
  const [inferenceLog, setInferenceLog]     = useState<InferenceEvent[]>([]);
  const [inferenceScores, setInferenceScores] = useState<Record<string, number>>({});
  const [apiBaseUrl] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // ── Refs ───────────────────────────────────
  const logRef          = useRef<HTMLDivElement>(null);
  const historyRef      = useRef<HTMLDivElement>(null);
  const inferenceLogRef = useRef<HTMLDivElement>(null);

  const addLog = useCallback((msg: string) => {
    setLog(prev => [...prev.slice(-49), `[${new Date().toLocaleTimeString()}] ${msg}`]);
  }, []);

  // Auto-scroll
  useEffect(() => { if (logRef.current)          logRef.current.scrollTop          = logRef.current.scrollHeight;          }, [log]);
  useEffect(() => { if (historyRef.current)       historyRef.current.scrollTop       = historyRef.current.scrollHeight;       }, [stepHistory]);
  useEffect(() => { if (inferenceLogRef.current)  inferenceLogRef.current.scrollTop  = inferenceLogRef.current.scrollHeight;  }, [inferenceLog]);

  // Health + API key check
  useEffect(() => {
    const check = async () => {
      try {
        const r = await fetch('/health', { signal: AbortSignal.timeout(2000) });
        setIsConnected(r.ok);
        if (r.ok) {
          const kr = await fetch('/api-key-status');
          if (kr.ok) setApiKeyConfigured((await kr.json()).configured);
        }
      } catch { setIsConnected(false); }
    };
    check();
    const id = setInterval(check, 5000);
    return () => clearInterval(id);
  }, []);

  // Auto-refresh env state while episode active
  useEffect(() => {
    if (!episodeActive || !isConnected) return;
    const id = setInterval(async () => {
      try {
        const r = await fetch('/state');
        if (r.ok) { const s: EnvState = await r.json(); setEnvState(s); if (s.done) setEpisodeActive(false); }
      } catch { /* silent */ }
    }, 2000);
    return () => clearInterval(id);
  }, [episodeActive, isConnected]);

  // ── Env handlers ───────────────────────────

  const handleReset = async () => {
    setIsLoading(true);
    setStepHistory([]);
    setLastReward(null);
    addLog(`[RESET] Starting task: ${selectedTask}`);

    if (isConnected) {
      try {
        const r = await fetch('/reset', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task_id: selectedTask }),
        });
        const obs: Observation = await r.json();
        setObservation(obs);
        setEpisodeActive(true);
        addLog(`[RESET] ✓ Episode started`);
        const sr = await fetch('/state');
        if (sr.ok) setEnvState(await sr.json());
      } catch (e) { addLog(`[ERROR] Reset failed: ${e}`); }
    } else {
      const task = tasks.find(t => t.task_id === selectedTask);
      setObservation({ ...MOCK_OBS, task_id: selectedTask, scenario: task?.description ?? MOCK_OBS.scenario });
      setEnvState({ ...MOCK_STATE, task_id: selectedTask, task_name: task?.name ?? '', max_steps: task?.max_steps ?? 20 });
      setEpisodeActive(true);
      addLog(`[MOCK] Episode started in offline mode`);
    }
    setIsLoading(false);
  };

  const handleStep = async (actionValue: string) => {
    if (!actionValue.trim() || !episodeActive) return;
    setIsLoading(true);
    const action = {
      action_type: selectedTask === 'atc_communication' ? 'radio_call' : selectedTask === 'emergency_diagnosis' ? 'flight_decision' : 'checklist_item',
      value: actionValue.trim(),
      reasoning: 'Dashboard action',
    };
    addLog(`[STEP] → ${action.action_type}: "${actionValue}"`);

    if (isConnected) {
      try {
        const r = await fetch('/step', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action),
        });
        const result: StepResult = await r.json();
        setObservation(result.observation);
        setLastReward(result.reward);
        setStepHistory(prev => [...prev, { step: result.observation.step_count, action: actionValue, score: result.reward.score, feedback: result.reward.feedback }]);
        addLog(`[REWARD] score=${result.reward.score.toFixed(3)} | ${result.reward.feedback.slice(0, 60)}`);
        if (result.done) { setEpisodeActive(false); addLog(`[DONE] Episode complete`); }
        const sr = await fetch('/state');
        if (sr.ok) setEnvState(await sr.json());
      } catch (e) { addLog(`[ERROR] Step failed: ${e}`); }
    } else {
      const mockReward: RewardData = { score: Math.random() * 0.1, partial_credit: 0.08, penalties: 0, feedback: `Mock: "${actionValue}"`, done: false };
      setLastReward(mockReward);
      setStepHistory(prev => [...prev, { step: prev.length + 1, action: actionValue, score: mockReward.score, feedback: mockReward.feedback }]);
      addLog(`[MOCK] score=${mockReward.score.toFixed(3)}`);
    }
    setCustomAction('');
    setIsLoading(false);
  };

  // ── Inference handlers ─────────────────────

  // Simulate a full inference run locally (no API key needed)
  const runSimulation = async () => {
    const TASK_SCRIPTS: Record<string, { actions: string[]; scores: number[] }> = {
      preflight_checklist: {
        actions: ['fuel_check','oil_level','control_surfaces','tire_pressure','lights_check','pitot_cover','fuel_caps','stall_warning','flaps_check','magnetos','avionics','master_switch'],
        scores:  [0.08, 0.08, 0.08, 0.08, 0.07, 0.08, 0.08, 0.06, 0.08, 0.07, 0.06, 0.08],
      },
      atc_communication: {
        actions: ['N12345 ready to taxi','N12345 holding short runway 28','N12345 cleared for takeoff','N12345 climbing to 3000','N12345 wilco'],
        scores:  [0.12, 0.11, 0.13, 0.10, 0.12],
      },
      emergency_diagnosis: {
        actions: ['throttle_full','carb_heat_on','fuel_pump_on','declare_mayday','best_glide_speed','find_landing_field','fuel_selector_both','restart_attempt','flaps_approach','touchdown'],
        scores:  [0.05, 0.06, 0.05, 0.07, 0.08, 0.06, 0.05, 0.04, 0.05, 0.06],
      },
    };

    const taskIds = ['preflight_checklist', 'atc_communication', 'emergency_diagnosis'];
    const finalScores: Record<string, number> = {};

    for (const task_id of taskIds) {
      setInferenceLog(prev => [...prev, { type: 'task_start', task_id, model: 'simulate' }]);
      await new Promise(r => setTimeout(r, 400));

      const script = TASK_SCRIPTS[task_id];
      let episodeScore = 0;

      for (let i = 0; i < script.actions.length; i++) {
        await new Promise(r => setTimeout(r, 280 + Math.random() * 200));
        const score = script.scores[i] * (0.85 + Math.random() * 0.3);
        episodeScore += score;
        const done = i === script.actions.length - 1;
        setInferenceLog(prev => [...prev, {
          type: 'step', task_id, step: i + 1,
          action: script.actions[i],
          score: parseFloat(score.toFixed(4)),
          feedback: done ? 'Task complete' : `Step ${i + 1} executed correctly`,
          done,
        }]);
      }

      const finalScore = Math.min(0.99, episodeScore);
      finalScores[task_id] = parseFloat(finalScore.toFixed(4));
      setInferenceLog(prev => [...prev, { type: 'task_done', task_id, score: finalScore }]);
      await new Promise(r => setTimeout(r, 300));
    }

    const average = Object.values(finalScores).reduce((a, b) => a + b, 0) / Object.values(finalScores).length;
    setInferenceScores(finalScores);
    setInferenceLog(prev => [...prev, { type: 'summary', scores: finalScores, average: parseFloat(average.toFixed(4)), model: 'simulate' }]);
  };

  const handleRunInference = async () => {
    setInferenceRunning(true);
    setInferenceLog([]);
    setInferenceScores({});

    // Free simulation mode — no API key, no server needed
    if (inferenceModel === 'simulate') {
      try { await runSimulation(); }
      finally { setInferenceRunning(false); }
      return;
    }

    if (!isConnected) {
      setInferenceLog([{ type: 'error', task_id: 'system', message: 'API not connected. Use Simulate mode or start the server.' }]);
      setInferenceRunning(false);
      return;
    }

    abortRef.current = new AbortController();

    try {
      const r = await fetch('/run-inference', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: inferenceModel,
          ...(apiBaseUrl.trim() ? { base_url: apiBaseUrl.trim() } : {}),
        }),
        signal: abortRef.current.signal,
      });
      if (!r.ok) {
        const err = await r.json();
        setInferenceLog([{ type: 'error', task_id: 'system', message: err.detail ?? 'Unknown error' }]);
        setInferenceRunning(false);
        return;
      }
      const reader = r.body?.getReader();
      const decoder = new TextDecoder();
      if (!reader) return;
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const event: InferenceEvent = JSON.parse(line);
            setInferenceLog(prev => [...prev, event]);
            if (event.type === 'summary') setInferenceScores(event.scores);
          } catch { /* skip */ }
        }
      }
    } catch (e: unknown) {
      if (e instanceof Error && e.name !== 'AbortError') {
        setInferenceLog(prev => [...prev, { type: 'error', task_id: 'system', message: String(e) }]);
      }
    } finally {
      setInferenceRunning(false);
    }
  };

  const handleStopInference = () => { abortRef.current?.abort(); setInferenceRunning(false); };

  // ── Derived ────────────────────────────────
  const currentTask   = tasks.find(t => t.task_id === selectedTask);
  const progressPct   = envState.max_steps > 0 ? (envState.step_count / envState.max_steps) * 100 : 0;
  const totalReward   = stepHistory.reduce((s, e) => s + e.score, 0);
  const summaryEvent  = [...inferenceLog].reverse().find((e): e is Extract<InferenceEvent, { type: 'summary' }> => e.type === 'summary');

  // ─────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0a0e1a] text-[#e5e7eb] font-mono select-none">
      {/* Grid overlay */}
      <div className="pointer-events-none fixed inset-0 opacity-[0.03]"
        style={{ backgroundImage: 'linear-gradient(#f59e0b 1px,transparent 1px),linear-gradient(90deg,#f59e0b 1px,transparent 1px)', backgroundSize: '40px 40px' }} />

      {/* ── LEFT SIDEBAR ──────────────────────── */}
      <aside className="relative z-10 flex flex-col w-56 shrink-0 border-r border-white/10 bg-[#0d1120]">
        {/* Logo */}
        <div className="flex items-center gap-2.5 px-4 py-4 border-b border-white/10">
          <div className="flex items-center justify-center w-8 h-8 rounded bg-amber-500/20 border border-amber-500/40">
            <Plane className="w-4 h-4 text-amber-400" />
          </div>
          <div>
            <div className="text-xs font-bold text-amber-400 tracking-widest uppercase">AviationEnv</div>
            <div className="text-[10px] text-white/30">OpenEnv v1.0.0</div>
          </div>
        </div>

        {/* Connection */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-white/10">
          {isConnected
            ? <><Wifi className="w-3 h-3 text-green-400" /><span className="text-[10px] text-green-400">API CONNECTED</span></>
            : <><WifiOff className="w-3 h-3 text-amber-400" /><span className="text-[10px] text-amber-400">MOCK MODE</span></>}
          <div className={`ml-auto w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-green-400 animate-pulse' : 'bg-amber-400'}`} />
        </div>

        {/* Task selector */}
        <div className="px-3 pt-3 pb-1">
          <div className="text-[9px] text-white/30 tracking-widest uppercase mb-2 px-1">Mission Select</div>
          <div className="flex flex-col gap-1">
            {tasks.map(task => {
              const Icon = TASK_ICONS[task.task_id as keyof typeof TASK_ICONS] ?? Target;
              const active = selectedTask === task.task_id;
              return (
                <button key={task.task_id} onClick={() => setSelectedTask(task.task_id)}
                  className={`flex items-start gap-2.5 px-2.5 py-2 rounded text-left transition-all ${active ? 'bg-amber-500/15 border border-amber-500/30 text-amber-300' : 'hover:bg-white/5 border border-transparent text-white/60 hover:text-white/80'}`}>
                  <Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${active ? 'text-amber-400' : 'text-white/30'}`} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold leading-tight truncate">{task.name}</div>
                    <span className={`inline-block mt-0.5 text-[9px] px-1.5 py-px rounded border font-mono ${DIFFICULTY_COLORS[task.difficulty]}`}>
                      {task.difficulty.toUpperCase()}
                    </span>
                  </div>
                  {active && <ChevronRight className="w-3 h-3 ml-auto mt-0.5 text-amber-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Stats */}
        <div className="mt-auto border-t border-white/10 px-4 py-3 space-y-2">
          <div className="flex justify-between text-[10px]">
            <span className="text-white/40">Episodes</span>
            <span className="text-amber-400 font-bold">{envState.total_episodes}</span>
          </div>
          <div className="flex justify-between text-[10px]">
            <span className="text-white/40">Best Score</span>
            <span className="text-green-400 font-bold">{(envState.best_score * 100).toFixed(1)}%</span>
          </div>
          <div className="flex justify-between text-[10px]">
            <span className="text-white/40">Steps</span>
            <span className="text-white/60">{envState.step_count}/{envState.max_steps}</span>
          </div>
        </div>
      </aside>

      {/* ── MAIN ──────────────────────────────── */}
      <main className="relative z-10 flex flex-col flex-1 min-w-0 overflow-hidden">

        {/* Top bar */}
        <div className="flex items-center gap-3 px-5 py-3 border-b border-white/10 bg-[#0d1120]/80 backdrop-blur shrink-0">
          {/* Tabs */}
          <div className="flex items-center gap-1 bg-white/5 rounded p-0.5">
            {(['env', 'inference'] as const).map(tab => (
              <button key={tab} onClick={() => setActiveTab(tab)}
                className={`flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-bold transition-all ${activeTab === tab ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'text-white/40 hover:text-white/60'}`}>
                {tab === 'env' ? <Activity className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
                {tab === 'env' ? 'ENVIRONMENT' : 'INFERENCE'}
                {tab === 'inference' && apiKeyConfigured && <span className="w-1.5 h-1.5 rounded-full bg-green-400 ml-0.5" />}
              </button>
            ))}
          </div>

          {/* Context label */}
          {activeTab === 'env' && currentTask && (
            <div className="flex items-center gap-2 ml-1">
              <span className="text-sm font-bold text-white">{currentTask.name}</span>
              <span className={`text-[10px] px-2 py-0.5 rounded border font-mono ${DIFFICULTY_COLORS[currentTask.difficulty]}`}>
                {currentTask.difficulty.toUpperCase()}
              </span>
            </div>
          )}

          <div className="ml-auto flex items-center gap-2">
            {activeTab === 'env' && (
              <>
                <div className="flex items-center gap-1.5 text-[10px] text-white/40">
                  <Clock className="w-3 h-3" /><span>{envState.elapsed_time.toFixed(1)}s</span>
                </div>
                <button onClick={handleReset} disabled={isLoading}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-bold bg-amber-500/20 border border-amber-500/40 text-amber-300 hover:bg-amber-500/30 transition-all disabled:opacity-50">
                  <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
                  RESET ENV
                </button>
              </>
            )}
            {activeTab === 'inference' && (
              inferenceRunning ? (
                <button onClick={handleStopInference}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-bold bg-red-500/20 border border-red-500/40 text-red-300 hover:bg-red-500/30 transition-all">
                  <StopCircle className="w-3 h-3" /> STOP
                </button>
              ) : (
                <button onClick={handleRunInference} disabled={!isConnected && inferenceModel !== 'simulate' || inferenceModel !== 'simulate' && !apiKeyConfigured}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-bold bg-amber-500/20 border border-amber-500/40 text-amber-300 hover:bg-amber-500/30 transition-all disabled:opacity-40 disabled:cursor-not-allowed">
                  <Play className="w-3 h-3" />
                  {inferenceModel === 'simulate' ? 'RUN SIMULATION' : 'RUN BASELINE'}
                </button>
              )
            )}
          </div>
        </div>

        {/* ── ENVIRONMENT TAB ─────────────────── */}
        {activeTab === 'env' && (
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Center column */}
            <div className="flex flex-col flex-1 min-w-0 overflow-y-auto p-4 gap-3 pb-8">

              {/* Scenario */}
              <div className="rounded border border-amber-500/30 bg-amber-500/5 p-3">
                <div className="text-[9px] text-amber-400/60 tracking-widest uppercase mb-1">Active Scenario</div>
                <p className="text-xs text-amber-100/80 leading-relaxed">{observation.scenario}</p>
              </div>

              {/* Current State */}
              <div className="rounded border border-white/10 bg-[#0d1120]">
                <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
                  <Terminal className="w-3 h-3 text-white/40" />
                  <span className="text-[9px] text-white/40 tracking-widest uppercase">Current State</span>
                  <span className="ml-auto text-[9px] text-white/20">step {observation.step_count}</span>
                </div>
                <pre className="p-3 text-[11px] text-green-300/80 overflow-x-auto leading-relaxed">
                  {JSON.stringify(observation.current_state, null, 2)}
                </pre>
              </div>

              {/* Available Actions */}
              <div className="rounded border border-white/10 bg-[#0d1120]">
                <div className="px-3 py-2 border-b border-white/10">
                  <span className="text-[9px] text-white/40 tracking-widest uppercase">Available Actions</span>
                </div>
                <div className="p-3 flex flex-wrap gap-2">
                  {observation.available_actions.length > 0 ? observation.available_actions.map(a => (
                    <button key={a} onClick={() => handleStep(a)} disabled={isLoading || !episodeActive}
                      className="px-3 py-1.5 rounded text-[11px] font-mono bg-white/5 border border-white/15 text-white/70 hover:bg-amber-500/15 hover:border-amber-500/40 hover:text-amber-300 transition-all disabled:opacity-40 disabled:cursor-not-allowed">
                      {a}
                    </button>
                  )) : (
                    <span className="text-[11px] text-white/20 italic">
                      {episodeActive ? 'No suggested actions' : 'Reset environment to start'}
                    </span>
                  )}
                </div>
              </div>

              {/* Custom action */}
              <div className="flex gap-2">
                <input type="text" value={customAction} onChange={e => setCustomAction(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleStep(customAction)}
                  placeholder="Type custom action value..."
                  disabled={!episodeActive || isLoading}
                  className="flex-1 px-3 py-2 rounded border border-white/15 bg-white/5 text-xs text-white/80 placeholder-white/20 focus:outline-none focus:border-amber-500/50 disabled:opacity-40 font-mono" />
                <button onClick={() => handleStep(customAction)} disabled={!customAction.trim() || !episodeActive || isLoading}
                  className="flex items-center gap-1.5 px-4 py-2 rounded text-[11px] font-bold bg-amber-500/20 border border-amber-500/40 text-amber-300 hover:bg-amber-500/30 transition-all disabled:opacity-40 disabled:cursor-not-allowed">
                  <Play className="w-3 h-3" /> EXECUTE
                </button>
              </div>

              {/* Hints */}
              {observation.hints.length > 0 && (
                <div className="rounded border border-blue-500/20 bg-blue-500/5 px-3 py-2">
                  <div className="text-[9px] text-blue-400/60 tracking-widest uppercase mb-1">Hints</div>
                  {observation.hints.map((h, i) => <div key={i} className="text-[11px] text-blue-300/70">• {h}</div>)}
                </div>
              )}

              {/* Progress */}
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-white/30">
                  <span>Episode Progress</span>
                  <span>{envState.step_count} / {envState.max_steps} steps</span>
                </div>
                <ScoreBar value={progressPct} max={100} color={envState.done ? '#22c55e' : '#f59e0b'} />
              </div>

              {/* Event log */}
              <div className="rounded border border-white/10 bg-black/40">
                <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
                  <Zap className="w-3 h-3 text-amber-400/60" />
                  <span className="text-[9px] text-white/30 tracking-widest uppercase">Event Log</span>
                </div>
                <div ref={logRef} className="h-28 overflow-y-auto p-2 space-y-0.5">
                  {log.map((line, i) => (
                    <div key={i} className={`text-[10px] leading-relaxed font-mono ${
                      line.includes('[ERROR]') ? 'text-red-400' :
                      line.includes('[REWARD]') ? 'text-green-400' :
                      line.includes('[DONE]') ? 'text-amber-400' :
                      line.includes('[RESET]') ? 'text-blue-400' : 'text-white/30'
                    }`}>{line}</div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right panel */}
            <aside className="flex flex-col w-64 shrink-0 border-l border-white/10 overflow-y-auto">
              {/* Score gauge */}
              <div className="flex flex-col items-center gap-2 px-4 py-5 border-b border-white/10">
                <div className="text-[9px] text-white/30 tracking-widest uppercase">Episode Score</div>
                <CircleScore score={envState.episode_score} />
                <div className="w-full space-y-1.5 mt-1">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-white/40">Cumulative</span>
                    <span className="text-amber-400 font-bold">{totalReward.toFixed(3)}</span>
                  </div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-white/40">Best</span>
                    <span className="text-green-400 font-bold">{(envState.best_score * 100).toFixed(1)}%</span>
                  </div>
                </div>
              </div>

              {/* Last reward */}
              {lastReward && (
                <div className="px-4 py-3 border-b border-white/10 space-y-2">
                  <div className="text-[9px] text-white/30 tracking-widest uppercase">Last Reward</div>
                  {[
                    { label: 'Score',   val: lastReward.score,          color: '#f59e0b' },
                    { label: 'Partial', val: lastReward.partial_credit, color: '#22c55e' },
                    { label: 'Penalty', val: lastReward.penalties,      color: '#ef4444' },
                  ].map(({ label, val, color }) => (
                    <div key={label}>
                      <div className="flex justify-between text-[10px] mb-0.5">
                        <span className="text-white/40">{label}</span>
                        <span className="font-bold" style={{ color }}>{val.toFixed(3)}</span>
                      </div>
                      <ScoreBar value={val} color={color} />
                    </div>
                  ))}
                  <div className="text-[10px] text-white/50 leading-relaxed border-t border-white/10 pt-2">
                    {lastReward.feedback}
                  </div>
                </div>
              )}

              {/* Step history */}
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-4 py-2 border-b border-white/10">
                  <span className="text-[9px] text-white/30 tracking-widest uppercase">Step History</span>
                </div>
                <div ref={historyRef} className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5">
                  {stepHistory.length === 0
                    ? <div className="text-[10px] text-white/20 italic text-center mt-4">No steps yet</div>
                    : stepHistory.slice(-20).map((entry, i) => (
                      <div key={i} className="flex items-start gap-2 py-1.5 border-b border-white/5">
                        <span className="text-[9px] text-white/20 w-5 shrink-0 mt-0.5">#{entry.step}</span>
                        <div className="flex-1 min-w-0">
                          <div className="text-[10px] text-white/60 truncate">{entry.action}</div>
                          <div className="text-[9px] text-white/30 truncate">{entry.feedback.slice(0, 40)}</div>
                        </div>
                        <span className={`text-[10px] font-bold shrink-0 ${entry.score > 0.05 ? 'text-green-400' : entry.score > 0 ? 'text-amber-400' : 'text-red-400'}`}>
                          {entry.score > 0 ? '+' : ''}{entry.score.toFixed(3)}
                        </span>
                      </div>
                    ))
                  }
                </div>
              </div>

              {/* Baseline reference */}
              <div className="px-4 py-3 border-t border-white/10">
                <div className="text-[9px] text-white/30 tracking-widest uppercase mb-2">Baseline (GPT-4o-mini)</div>
                {BASELINE_SCORES.map(({ id, label, score }) => (
                  <div key={id} className="mb-1.5">
                    <div className="flex justify-between text-[10px] mb-0.5">
                      <span className="text-white/40">{label}</span>
                      <span className="text-white/60">{(score * 100).toFixed(0)}%</span>
                    </div>
                    <ScoreBar value={score} color={id === selectedTask ? '#f59e0b' : '#374151'} />
                  </div>
                ))}
                <div className="flex justify-between text-[10px] mt-2 pt-2 border-t border-white/10">
                  <span className="text-white/40">Average</span>
                  <span className="text-amber-400 font-bold">57.0%</span>
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* ── INFERENCE TAB ───────────────────── */}
        {activeTab === 'inference' && (
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Left: config + live log */}
            <div className="flex flex-col flex-1 min-w-0 overflow-hidden p-4 gap-3">

              {/* API key status — only relevant for non-simulate models */}
              <div className={`flex items-center gap-2.5 px-3 py-2.5 rounded border text-[11px] ${
                inferenceModel === 'simulate'
                  ? 'border-green-500/30 bg-green-500/5 text-green-300'
                  : apiKeyConfigured === null ? 'border-white/10 text-white/30'
                  : apiKeyConfigured ? 'border-green-500/30 bg-green-500/5 text-green-300'
                  : 'border-amber-500/30 bg-amber-500/5 text-amber-300'
              }`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${
                  inferenceModel === 'simulate' || apiKeyConfigured ? 'bg-green-400' : 'bg-amber-400'
                }`} />
                {inferenceModel === 'simulate'
                  ? '✓ Simulate mode — runs entirely in the browser, no API key needed'
                  : apiKeyConfigured === null ? 'Checking API key...'
                  : apiKeyConfigured ? 'OPENAI_API_KEY configured — ready to run inference'
                  : 'OPENAI_API_KEY not set — switch to Simulate or add key in Settings → Secrets'}
              </div>

              {/* Model selector */}
              <div className="flex items-start gap-3">
                <span className="text-[10px] text-white/40 tracking-widest uppercase shrink-0 mt-1.5">Model</span>
                <div className="flex gap-1.5 flex-wrap">
                  {MODELS.map(m => (
                    <button key={m.id} onClick={() => setInferenceModel(m.id)} disabled={inferenceRunning}
                      className={`flex flex-col px-3 py-1.5 rounded text-left border transition-all disabled:opacity-40 ${
                        inferenceModel === m.id
                          ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                          : 'bg-white/5 border-white/10 text-white/50 hover:text-white/70 hover:border-white/20'
                      }`}>
                      <span className="text-[11px] font-mono font-bold">{m.label}</span>
                      <span className={`text-[9px] ${m.free ? 'text-green-400' : 'text-white/30'}`}>
                        {m.free ? '✓ FREE' : m.desc}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Live stream log */}
              <div className="flex-1 flex flex-col min-h-0 rounded border border-white/10 bg-black/40 overflow-hidden">
                <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0">
                  <Terminal className="w-3 h-3 text-amber-400/60" />
                  <span className="text-[9px] text-white/30 tracking-widest uppercase">Live Stream</span>
                  {inferenceRunning && (
                    <span className="ml-auto flex items-center gap-1.5 text-[10px] text-amber-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                      RUNNING
                    </span>
                  )}
                </div>
                <div ref={inferenceLogRef} className="flex-1 overflow-y-auto p-3 space-y-1 font-mono text-[11px]">
                  {inferenceLog.length === 0 ? (
                    <div className="text-white/20 italic">
                      {inferenceRunning ? 'Waiting for first event...' : 'Press RUN BASELINE to start inference'}
                    </div>
                  ) : inferenceLog.map((event, i) => {
                    if (event.type === 'task_start') return (
                      <div key={i} className="text-blue-400 border-t border-white/5 pt-1 mt-1">
                        ▶ Task: {event.task_id} — model: {event.model}
                      </div>
                    );
                    if (event.type === 'step') return (
                      <div key={i} className={`flex gap-2 ${event.score > 0.05 ? 'text-green-300/80' : event.score > 0 ? 'text-amber-300/80' : 'text-red-300/80'}`}>
                        <span className="text-white/20 shrink-0">#{event.step}</span>
                        <span className="text-white/50 shrink-0">{event.action.slice(0, 28)}</span>
                        <span className="shrink-0">{event.score > 0 ? '+' : ''}{event.score.toFixed(3)}</span>
                        <span className="text-white/30 truncate">{event.feedback.slice(0, 50)}</span>
                      </div>
                    );
                    if (event.type === 'task_done') return (
                      <div key={i} className="text-amber-400 font-bold">
                        ✓ {event.task_id}: {(event.score * 100).toFixed(2)}%
                      </div>
                    );
                    if (event.type === 'error') return (
                      <div key={i} className="text-red-400">
                        ✗ ERROR [{event.task_id}]: {event.message}
                      </div>
                    );
                    if (event.type === 'summary') return (
                      <div key={i} className="mt-2 pt-2 border-t border-white/10 text-green-400 font-bold">
                        ══ DONE — avg: {(event.average * 100).toFixed(2)}% ══
                      </div>
                    );
                    return null;
                  })}
                </div>
              </div>
            </div>

            {/* Right: results panel */}
            <aside className="flex flex-col w-72 shrink-0 border-l border-white/10 overflow-y-auto">
              <div className="px-4 py-3 border-b border-white/10 flex items-center gap-2">
                <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
                <span className="text-[10px] text-white/50 tracking-widest uppercase">Results</span>
              </div>

              {/* Summary scores */}
              <div className="px-4 py-4 space-y-4">
                {BASELINE_SCORES.map(({ id, label, score: baseline }) => {
                  const live = inferenceScores[id];
                  const hasLive = live !== undefined;
                  return (
                    <div key={id}>
                      <div className="flex justify-between text-[10px] mb-1">
                        <span className="text-white/60 font-semibold">{label}</span>
                        <div className="flex items-center gap-2">
                          {hasLive && (
                            <span className={`font-bold ${live >= baseline ? 'text-green-400' : 'text-red-400'}`}>
                              {(live * 100).toFixed(1)}%
                            </span>
                          )}
                          <span className="text-white/20">{(baseline * 100).toFixed(0)}% base</span>
                        </div>
                      </div>
                      {/* Baseline bar */}
                      <div className="space-y-1">
                        <ScoreBar value={baseline} color="#374151" />
                        {hasLive && <ScoreBar value={live} color={live >= baseline ? '#22c55e' : '#f59e0b'} />}
                      </div>
                      {hasLive && (
                        <div className={`text-[9px] mt-0.5 ${live >= baseline ? 'text-green-400' : 'text-amber-400'}`}>
                          {live >= baseline ? '▲' : '▼'} {Math.abs((live - baseline) * 100).toFixed(1)}% vs baseline
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Average */}
              {summaryEvent && (
                <div className="mx-4 mb-4 p-3 rounded border border-amber-500/30 bg-amber-500/5">
                  <div className="text-[9px] text-amber-400/60 tracking-widest uppercase mb-2">Run Average</div>
                  <div className="flex items-end gap-2">
                    <span className="text-3xl font-bold text-amber-400">{(summaryEvent.average * 100).toFixed(1)}</span>
                    <span className="text-white/40 text-sm mb-1">%</span>
                  </div>
                  <div className="text-[10px] text-white/30 mt-1">model: {summaryEvent.model}</div>
                  <ScoreBar value={summaryEvent.average} color="#f59e0b" />
                </div>
              )}

              {/* How it works */}
              <div className="px-4 py-3 border-t border-white/10 mt-auto">
                <div className="text-[9px] text-white/30 tracking-widest uppercase mb-2">How It Works</div>
                <div className="space-y-1.5 text-[10px] text-white/40 leading-relaxed">
                  <div>1. LLM receives scenario + state as prompt</div>
                  <div>2. Responds with JSON action</div>
                  <div>3. Environment executes + returns reward</div>
                  <div>4. Repeat until episode done</div>
                </div>
                <div className="mt-3 text-[9px] text-white/20 font-mono">
                  POST /run-inference → ndjson stream
                </div>
              </div>
            </aside>
          </div>
        )}
      </main>

      {/* ── STATUS BAR ────────────────────────── */}
      <div className="fixed bottom-0 left-0 right-0 z-20 flex items-center gap-4 px-4 py-1.5 border-t border-white/10 bg-[#0a0e1a]/95 backdrop-blur text-[10px] font-mono">
        <div className="flex items-center gap-1.5">
          <div className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-green-400 animate-pulse' : 'bg-amber-400'}`} />
          <span className="text-white/30">{isConnected ? 'API' : 'MOCK'}</span>
        </div>
        <span className="text-white/20">|</span>
        <span className="text-white/40">task: <span className="text-amber-400">{envState.task_id || '—'}</span></span>
        <span className="text-white/20">|</span>
        <span className="text-white/40">step: <span className="text-white/60">{envState.step_count}/{envState.max_steps}</span></span>
        <span className="text-white/20">|</span>
        <span className="text-white/40">score: <span className="text-green-400">{(envState.episode_score * 100).toFixed(2)}%</span></span>
        <span className="text-white/20">|</span>
        <span className={envState.done ? 'text-green-400' : episodeActive ? 'text-amber-400' : 'text-white/30'}>
          {envState.done ? '● DONE' : episodeActive ? '● ACTIVE' : '○ IDLE'}
        </span>
        {activeTab === 'inference' && inferenceRunning && (
          <><span className="text-white/20">|</span><span className="text-amber-400 animate-pulse">● INFERENCE RUNNING</span></>
        )}
        <div className="ml-auto text-white/20">AviationEnv OpenEnv v1.0.0</div>
      </div>
    </div>
  );
}
