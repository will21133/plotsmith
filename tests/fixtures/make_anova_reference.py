"""Reference values for core/anova.ts. Run: uv run --with statsmodels --with pandas --with pingouin python make_anova_reference.py"""
import json, itertools, numpy as np, pandas as pd, pingouin as pg, statsmodels.formula.api as smf
from statsmodels.stats.anova import anova_lm
from statsmodels.stats.multitest import multipletests
from scipy.stats import t as T
rg = np.random.default_rng(7)
def two(name, a, b, sizes):
    rows = [dict(a=f'a{i}', b=f'b{j}', y=round(float(10 + i * 1.5 + j * 2 - i * j + rg.normal(0, 1.2)), 3)) for i in range(a) for j in range(b) for _ in range(sizes(i, j))]
    d = pd.DataFrame(rows); m = smf.ols('y ~ C(a, Sum) * C(b, Sum)', d).fit(); t = anova_lm(m, typ=3)
    mse, df = float(m.mse_resid), float(m.df_resid); pairs = []
    for i in range(a):
        for p, q in itertools.combinations(range(b), 2):
            x, z = (d[(d.a == f'a{i}') & (d.b == f'b{k}')].y for k in (p, q)); tt = (z.mean() - x.mean()) / np.sqrt(mse * (1 / len(x) + 1 / len(z))); pairs.append(dict(a=i, p=p, q=q, t=float(tt), raw=float(2 * T.sf(abs(tt), df))))
    for k, v in zip(pairs, multipletests([k['raw'] for k in pairs], method='holm')[1]): k['holm'] = float(v)
    names = ['C(a, Sum)', 'C(b, Sum)', 'C(a, Sum):C(b, Sum)', 'Residual']
    return dict(name=name, data=rows, table=[[float(t.loc[n, c]) if pd.notna(t.loc[n, c]) else None for c in ('sum_sq', 'df', 'F', 'PR(>F)')] for n in names], pairs=pairs)
out = dict(two=[two('balanced', 2, 3, lambda i, j: 6), two('unbalanced', 3, 2, lambda i, j: 3 + (i + 2 * j) % 4)])
s = rg.normal(0, 2, 12); w = [[round(float(20 + s[k] + c * 0.8 + rg.normal(0, 0.6 + 0.5 * c)), 3) for c in range(4)] for k in range(12)]
l = pd.DataFrame([dict(s=i, c=f'c{j}', y=v) for i, r in enumerate(w) for j, v in enumerate(r)])
r = pg.rm_anova(l, dv='y', within='c', subject='s', correction=True, detailed=True); q = r.iloc[0].to_dict(); print(q)
eps = float(pg.epsilon(l.pivot(index='s', columns='c', values='y'), correction='gg'))
pair = pg.pairwise_tests(l, dv='y', within='c', subject='s', padjust='holm')
col = lambda *n: next(c for c in pair.columns if c in n)
out['repeated'] = dict(data=w, F=float(q['F']), p=float(q.get('p_unc', q.get('p-unc'))), pgg=float(q.get('p_GG_corr', q.get('p-GG-corr'))), eps=eps, holm=[float(v) for v in pair[col('p_corr', 'p-corr')]])
json.dump(out, open('anova_reference.json', 'w'), indent=1)
