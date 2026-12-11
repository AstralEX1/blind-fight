# Kill-fact balance harness (pass 1)

Harness only. It observes the unmodified sim in `src/sim`; no product file imports it.

Run from `game/` (tsx runs through `npx`; there is no local install):

    sh scripts/balance/facts.sh                    # all runs, 9 parallel shards, about 10 min on 10 CPUs
    python3 scripts/balance/facts_agg.py scripts/balance/results/pass1 > scripts/balance/results/facts_report.md
    python3 scripts/balance/match_model.py scripts/balance/results/pass1 --variant v1,v2 --n 20000 --seed 1 --out scripts/balance/results/model.json > scripts/balance/results/match_model_report.md
    python3 scripts/balance/intrigue_tune.py scripts/balance/results/pass1 v2 20000

Files:
- `killclass.ts`: watches a fight and writes one record per death with the raw numbers behind each kill fact (distance, air time, block time, killer HP, cause).
- `facts-run.ts`: runs bot-vs-bot fights. Flags `--n` (fights per arena), `--seed`, `--skills a,b`, `--weapon`, `--probe` (stat change for fighter A), `--shard i/N`, `--name`, `--out`.
- `facts_agg.py`: kill-fact tables, per-card rates, sweeps of every threshold from the raw records.
- `variants.py`: threshold and pattern sets (v1 = CARDS.md, v2 = A5 proposal).
- `match_model.py`: CARDS.md section 5 scoring model that draws kill masks from the measured pool.
- `intrigue_tune.py`: Intrigue sweeps (All In, Clean Sheet, Jackpot).
- Raw `*.jsonl` results are git-ignored; the `.md` and `.json` reports are kept.
