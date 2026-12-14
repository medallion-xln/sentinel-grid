"""Check only a rank claim over supplied scores. No model-generated expressions."""
import json
import sys
from z3 import Or, RealVal, Solver, unsat

scores = [RealVal(str(x)) for x in json.loads(sys.argv[1])]
selected = scores[int(sys.argv[2])]
solver = Solver()
solver.add(Or([s > selected for s in scores]))
print(json.dumps({'maximum': solver.check() == unsat}))
