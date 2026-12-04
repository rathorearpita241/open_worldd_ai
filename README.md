# Pathfinding Race Lab: BFS vs Dijkstra vs A* on a world that moves

A Pygame game for a Design and Analysis of Algorithms (DAA) project. **BFS, Dijkstra and A* race
across the same map at the same time.** Obstacles move while they run, some rounds have **no route at all**,
and after **every round** you get a full comparison of the three algorithms.

## Quick start
```bash
python -m venv .venv
# Windows:  .\.venv\Scripts\Activate.ps1      macOS/Linux:  source .venv/bin/activate
python -m pip install -r requirements.txt
python main.py
```
Python 3.10+ is required (3.12 recommended). Windows PowerShell blocked? Run
`Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` first.

## How the game works
- Three agents (orange **BFS**, purple **Dijkstra**, cyan **A\***) start at **S** and head for **G**.
- All three live in the **same world**, so they are always judged on identical obstacle movements.
- **Red boulders move** (one random step every 2 ticks). Grey stone walls and green trees stay put.
- **Mud** (brown) costs 3 ticks to cross. BFS only counts steps, so mud is where Dijkstra/A* beat it.
- The **moving gate** (scenario *Moving gate*) opens and closes every 12 ticks.
- When a boulder lands on an agent's planned route, that agent **re-plans** with its own algorithm.
- When no route exists an agent **waits and retries** every 3 ticks and gives up after 30 ticks (**NO PATH**).

## Choosing your start and end point
Click a free cell to place the goal, **Shift+click** to place the start (or press **S** so plain clicks place the start). Your points are kept when you press NEW ROUND. In *Goal sealed* and *Start trapped* the walls are rebuilt around the new point, so those scenarios still have no path. In the other scenarios the map stays as it is.

## Scenarios (press C or use the < > buttons)
| Scenario | Route exists? | What it tests |
|---|---|---|
| Solvable | Yes | Re-planning around moving boulders |
| Goal sealed | **No** | Cost of proving the goal is unreachable (goal walled in) |
| Start trapped | **No** | Instant failure: start walled in |
| Moving gate | Comes and goes | Waiting/retrying when a path appears and vanishes |
| Random mix | Varies | Each new round picks one at random |

An independent flood-fill checks whether a route really existed at tick 0 ("ground truth"), so the
**Verdict** column tells you whether each algorithm's first answer (path found / no path) was correct.

## The comparison you get every round
When all three agents finish, a results screen opens, the same table is printed in the console, and rows
are appended to `results/race_log.csv` (latest table also in `results/last_round.txt`).

| Column | Meaning |
|---|---|
| Result | REACHED / NO PATH / TIMEOUT |
| Ticks | Time to reach the goal (includes mud slowdown and waiting) |
| Steps / Cost | Cells walked / terrain cost walked |
| Replans / Searches | Re-plans caused by moving obstacles / all searches including retries |
| Nodes, Time ms | Total nodes explored and total search time over the whole round |
| 1st-search nodes | Work for the very first search (the "is there a path?" answer) |
| Verdict | Was the first answer correct against ground truth? |

Ranking: reached first, then earlier arrival, then fewer nodes explored, then search time.
The results screen also shows **session totals** (wins, success rate, average nodes/time, correct no-path verdicts).
Search time in ms is noisy on small maps; node counts are the stable metric.

## Controls
| Key / button | Action |
|---|---|
| Space / START | Start, pause, or replay the finished round |
| N / STEP | Advance one tick |
| F / FINISH | Run the round to the end instantly (shows the comparison) |
| R / RESTART | Replay the same map from tick 0 |
| G / NEW ROUND | Generate a new map for the chosen scenario |
| C or < > | Change scenario |
| D | Dynamic obstacles on/off |
| E | Edit mode: left-click toggles obstacles |
| T | Mud on/off (applies to next new round) |
| H | Show the last comparison again |
| Left-click map | Set the **goal** (or the **start**, see S) and restart the race |
| Shift + left-click | Set the **start** point |
| S / CLICK SETS | Switch what a plain left-click places: GOAL or START |
| Right-click map | Add/remove an obstacle (agents re-plan if affected) |
| SLOW / MED / FAST | Simulation speed |
| Esc | Quit |

## No window? Headless mode and benchmarks
```bash
python main.py --headless --scenario "Goal sealed" --rounds 5     # prints each round's comparison
python -m analysis.benchmark                                       # 20 rounds of every scenario + charts
python -m analysis.benchmark --scenario "Goal sealed" --rounds 50
python -m analysis.benchmark --static                              # frozen obstacles
```
Outputs: `results/benchmark_results.csv`, `results/nodes_by_scenario.png`, `results/time_by_scenario.png`.

## Tests
```bash
python -m unittest discover -s tests -v
```

## Project structure
```text
main.py                     Pygame game (UI, controls, results screen) + CLI
algorithms/pathfinding.py   BFS, Dijkstra, A* (return path, nodes explored, time)
game/world.py               Map, moving boulders, mud, moving gate, scenarios, reachability oracle
game/simulation.py          The race: shared world, re-planning, waiting, ranking
analysis/report.py          Comparison tables, CSV log, session totals
analysis/benchmark.py       Headless multi-round benchmark and charts
tests/                      Unit tests
```

## Complexity notes
V = walkable cells, E = neighbour links.
- BFS: O(V + E) time, O(V) memory; shortest in **steps**, ignores terrain cost.
- Dijkstra (binary heap): O((V + E) log V); shortest in **cost**.
- A* (Manhattan heuristic, admissible because the cheapest move costs 1): same worst case as Dijkstra but
  usually explores far fewer nodes when a route exists.
- **No path:** all three must exhaust the whole reachable region before they can say "no route", so node counts
  tie. A*'s heuristic cannot help, and its heap overhead typically makes it slower than BFS. Seeing this is the point of the *Goal sealed* scenario.
- Re-planning re-runs the full search each time; D* Lite would repair it incrementally (not implemented).
