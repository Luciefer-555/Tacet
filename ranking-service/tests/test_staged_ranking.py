import os
import sys
from pathlib import Path

if os.environ.get('NODE_ENV') != 'test':
    raise RuntimeError('Ranking test fixtures require NODE_ENV=test.')
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

def test_ranking_uses_each_submissions_deepest_stage(monkeypatch):
    import main

    seen = []
    def score(problem, submission, siblings):
        seen.append((problem['title'], problem['description'], submission['id']))
        return {'finalScore': 70, 'rationale': 'fixture', 'flags': []}
    monkeypatch.setattr(main, 'score_submission', score)
    request = main.RankRequest(
        problem={'title': 'Track', 'description': 'Overview', 'problemFormat': 'coding'},
        submissions=[
            {'id': 'first', 'code': 'a', 'stageTitle': 'Tokenizer', 'stageDescription': 'Split text', 'stageIndex': 0},
            {'id': 'last', 'code': 'b', 'stageTitle': 'Predictor', 'stageDescription': 'Choose the next token', 'stageIndex': 2},
        ],
    )
    main._score_batch(request)
    assert seen == [('Tokenizer', 'Split text', 'first'), ('Predictor', 'Choose the next token', 'last')]
