"""Reference values for the mixed design (core/anova.ts) and for clustering (core/cluster.ts).
Run: uv run --with pandas --with pingouin --with scipy python make_mixed_reference.py
The groups of different size are added by make_mixed_reference.R (package car)."""
import json, numpy as np, pandas as pd, pingouin as pg
from scipy.cluster.hierarchy import linkage, leaves_list
from scipy.spatial.distance import pdist
from scipy.stats import zscore
rg = np.random.default_rng(11)
def mixed(name, sizes, k):
    out, sid = [], 0
    for g, n in enumerate(sizes):
        rows = []
        for _ in range(n):
            s = rg.normal(0, 1.5); rows.append([round(float(20 + g + c * (0.6 + 0.5 * g) + s + rg.normal(0, 0.6 + 0.3 * c)), 2) for c in range(k)])
        out.append(rows)
    return dict(name=name, groups=out)
sets = [mixed('balanced 2 x 3', [8, 8], 3), mixed('balanced 3 x 4', [6, 6, 6], 4), mixed('balanced 2 x 2', [10, 10], 2), mixed('unequal 2 x 3', [5, 9], 3), mixed('unequal 3 x 4', [4, 7, 10], 4), mixed('small', [2, 3], 5)]
for q in sets:
    if not q['name'].startswith('balanced'): continue
    l = pd.DataFrame([dict(s=f'{g}_{i}', g=f'g{g}', c=f'c{c}', y=v) for g, rows in enumerate(q['groups']) for i, r in enumerate(rows) for c, v in enumerate(r)])
    t = pg.mixed_anova(l, dv='y', within='c', between='g', subject='s', correction=True); t = t.set_index('Source'); col = next(c for c in t.columns if c in ('p-unc', 'p_unc'))
    q['pingouin'] = {k: dict(ss=float(t.loc[k, 'SS']), F=float(t.loc[k, 'F']), p=float(t.loc[k, col])) for k in ('g', 'c', 'Interaction')}
json.dump(sets, open('mixed_reference.json', 'w'))
heat = []
for name, (r, c) in dict(small=(7, 5), wide=(4, 12), tall=(40, 6)).items():
    base = rg.normal(0, 1, (r, 2)) @ rg.normal(0, 1, (2, c)) + rg.normal(0, 0.5, (r, c)) + 5; base = np.round(base, 2)
    q = dict(name=name, data=base.tolist(), trees=[])
    for m in ('average', 'complete', 'single', 'ward'):
        for d in ('euclidean', 'correlation'):
            if m == 'ward' and d == 'correlation': continue
            for axis in ('rows', 'columns'):
                x = base if axis == 'rows' else base.T; z = linkage(pdist(x, d), m)
                q['trees'].append(dict(method=m, distance=d, axis=axis, height=z[:, 2].tolist(), order=leaves_list(z).tolist()))
    q['zrows'] = zscore(base, axis=1, ddof=1).tolist(); q['zcols'] = zscore(base, axis=0, ddof=1).tolist(); heat.append(q)
json.dump(heat, open('cluster_reference.json', 'w'))
