# Charts with matplotlib

## Defaults that read well

```python
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter

plt.rcParams.update({
    "font.family": ["Noto Sans", "DejaVu Sans"],   # Vietnamese glyphs
    "font.size": 11,
    "axes.titlesize": 14,
    "axes.titleweight": "bold",
    "axes.spines.top": False,
    "axes.spines.right": False,
    "figure.dpi": 100,
})
```

## Sorted bar chart with units and value labels

```python
summary = df.groupby("region", as_index=False)["revenue_vnd_million"].sum()
summary = summary.sort_values("revenue_vnd_million", ascending=True)

fig, ax = plt.subplots(figsize=(9, 5))
bars = ax.barh(summary["region"], summary["revenue_vnd_million"], color="#4472C4")
ax.set_title("Doanh thu theo miền, Q3 2026")
ax.set_xlabel("Doanh thu (triệu đồng)")
ax.set_ylabel("")
ax.xaxis.set_major_formatter(FuncFormatter(lambda value, _: f"{value:,.0f}"))
ax.bar_label(bars, labels=[f"{v:,.0f}" for v in summary["revenue_vnd_million"]], padding=3)
ax.set_xlim(0, summary["revenue_vnd_million"].max() * 1.15)
fig.tight_layout()
fig.savefig("/home/sandbox/outputs/revenue_by_region.png", dpi=150)
plt.close(fig)
```

## Time series

```python
fig, ax = plt.subplots(figsize=(10, 4.5))
for name, group in df.groupby("product"):
    ax.plot(group["month"], group["units"], marker="o", label=name)
ax.set_title("Sản lượng theo tháng")
ax.set_xlabel("Tháng")
ax.set_ylabel("Sản lượng (đơn vị)")
ax.legend(frameon=False, ncols=3)
fig.autofmt_xdate()
fig.tight_layout()
fig.savefig("/home/sandbox/work/units.png", dpi=150)
plt.close(fig)
```

## Choosing a chart

- Comparison across categories: horizontal bars, sorted.
- Change over time: line (bars for few periods).
- Share of a whole: stacked bar or a sorted table; pie only for ≤ 4 parts.
- Distribution: histogram or box plot; state the bin width.
- Relationship: scatter with labelled axes; mention correlation ≠ causation.

## Checks

- Title says what and when; axis labels carry units; numbers formatted with
  thousands separators; no overlapping tick labels (rotate or use barh).
- Colour-blind safe palette (`tab10` or a single hue); highlight one series at
  most.
- Look at the saved PNG with `read_resource` before using it.
