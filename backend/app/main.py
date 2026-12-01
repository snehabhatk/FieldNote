import json
from functools import lru_cache

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .config import DATA_PATH, FEATURES, METADATA_PATH, METRICS_PATH, MODEL_PATH
from .schemas import PredictionInput

app = FastAPI(title="Crop Yield Estimation API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def get_dataset() -> pd.DataFrame:
    if not DATA_PATH.is_file():
        raise RuntimeError(f"Dataset file not found: {DATA_PATH}")
    frame = pd.read_csv(DATA_PATH)
    required = set(FEATURES + ["yield"])
    missing = required.difference(frame.columns)
    if missing:
        raise RuntimeError(f"Dataset is missing required columns: {sorted(missing)}")
    return frame


@lru_cache(maxsize=1)
def get_model():
    if not MODEL_PATH.is_file():
        raise RuntimeError(f"Model file not found: {MODEL_PATH}")
    return joblib.load(MODEL_PATH)


def _unique_values(frame: pd.DataFrame, column: str) -> list[str]:
    return sorted(frame[column].dropna().astype(str).unique().tolist())


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/overview")
def dataset_overview():
    frame = get_dataset()
    return {
        "rows": int(len(frame)),
        "columns": frame.columns.tolist(),
        "year_range": [int(frame.year_start.min()), int(frame.year_start.max())],
        "states": int(frame.state_name.nunique()),
        "districts": int(frame.district_name.nunique()),
        "crops": int(frame.crop_name.nunique()),
        "categories": int(frame.crop_category.nunique()),
        "seasons": _unique_values(frame, "season"),
    }


@app.get("/api/options")
def valid_options(state_name: str | None = None):
    frame = get_dataset()
    districts_frame = frame
    if state_name is not None:
        districts_frame = frame[frame.state_name == state_name]
        if districts_frame.empty:
            raise HTTPException(status_code=404, detail="State was not found in the dataset")
    records = frame[["crop_name", "crop_category"]].dropna().drop_duplicates()
    crops_by_category = {
        category: sorted(records.loc[records.crop_category == category, "crop_name"].astype(str).unique().tolist())
        for category in sorted(records.crop_category.astype(str).unique())
    }
    return {
        "states": _unique_values(frame, "state_name"),
        "districts": _unique_values(districts_frame, "district_name"),
        "crops": _unique_values(frame, "crop_name"),
        "categories": _unique_values(frame, "crop_category"),
        "seasons": _unique_values(frame, "season"),
        "crops_by_category": crops_by_category,
    }


@app.post("/api/predict")
def predict_yield(payload: PredictionInput):
    frame = get_dataset()
    matches = frame[
        (frame.state_name == payload.state_name)
        & (frame.district_name == payload.district_name)
        & (frame.season == payload.season)
        & (frame.crop_category == payload.crop_category)
        & (frame.crop_name == payload.crop_name)
    ]
    if matches.empty:
        raise HTTPException(status_code=422, detail="The selected state, district, season, category and crop combination is not present in the dataset")
    try:
        model = get_model()
        row = pd.DataFrame([[getattr(payload, name) for name in FEATURES]], columns=FEATURES)
        prediction = float(model.predict(row)[0])
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(status_code=500, detail=f"Prediction failed: {exc}") from exc
    return {"predicted_yield_kg_per_hectare": prediction, "features": payload.model_dump()}


@app.get("/api/historical/comparison")
def historical_comparison(
    state_name: str,
    district_name: str,
    crop_names: list[str] = Query(..., min_length=1),
    season: str | None = None,
):
    frame = get_dataset()
    subset = frame[(frame.state_name == state_name) & (frame.district_name == district_name) & frame.crop_name.isin(crop_names)]
    if season:
        subset = subset[subset.season == season]
    if subset.empty:
        raise HTTPException(status_code=404, detail="No historical records match the requested location and crops")
    grouped = subset.groupby(["year_start", "crop_name"], as_index=False).agg(
        mean_yield=("yield", "mean"), records=("yield", "size")
    )
    return {"state_name": state_name, "district_name": district_name, "season": season,
            "data": grouped.sort_values(["year_start", "crop_name"]).to_dict(orient="records")}


@app.get("/api/historical/trend")
def historical_trend(
    state_name: str,
    district_name: str,
    crop_name: str,
    season: str | None = None,
):
    frame = get_dataset()
    subset = frame[(frame.state_name == state_name) & (frame.district_name == district_name) & (frame.crop_name == crop_name)]
    if season:
        subset = subset[subset.season == season]
    if subset.empty:
        raise HTTPException(status_code=404, detail="No historical records match the requested crop and location")
    grouped = subset.groupby("year_start", as_index=False).agg(mean_yield=("yield", "mean"), records=("yield", "size"))
    return {"state_name": state_name, "district_name": district_name, "crop_name": crop_name, "season": season,
            "data": grouped.sort_values("year_start").to_dict(orient="records")}


@app.get("/api/advisory")
def crop_advisory(
    state_name: str,
    district_name: str,
    season: str,
    min_records: int = Query(8, ge=1, le=10000),
    min_years: int = Query(4, ge=3, le=12),
    limit: int = Query(5, ge=1, le=20),
):
    frame = get_dataset()
    subset = frame[
        (frame.state_name == state_name)
        & (frame.district_name == district_name)
        & (frame.season == season)
    ]
    analysis = {
        "min_records": min_records,
        "min_years": min_years,
        "recent_window_years": 3,
        "weights": {"recent_performance": 0.30, "historical_trend": 0.30, "stability": 0.25, "record_support": 0.15},
        "stability_bands": "CV <= 25%: lower variation; <= 50%: moderate variation; > 50%: higher variation",
        "score_note": "Scores are relative percentiles among eligible crops for this location and season; unavailable measures are neutral, one eligible crop has no score, and scores are not probabilities or agronomic recommendations.",
    }
    if subset.empty:
        return {
            "state_name": state_name,
            "district_name": district_name,
            "season": season,
            "analysis": analysis,
            "eligible_crops": 0,
            "insufficient_crops": 0,
            "shortlist": [],
            "message": "No historical records match this location and season.",
        }

    grouped = subset.groupby(["crop_name", "year_start"], as_index=False).agg(
        mean_yield=("yield", "mean"), records=("yield", "size")
    )
    candidates = []
    insufficient_crops = 0
    for crop_name, crop_history in grouped.groupby("crop_name"):
        crop_history = crop_history.sort_values("year_start").reset_index(drop=True)
        record_count = int(crop_history.records.sum())
        year_count = int(len(crop_history))
        if record_count < min_records or year_count < min_years:
            insufficient_crops += 1
            continue

        annual_values = crop_history.mean_yield.astype(float)
        weights = crop_history.records.astype(float)
        historical_average = float((annual_values * weights).sum() / weights.sum())
        recent = crop_history.tail(3)
        previous = crop_history.iloc[max(0, year_count - 6):year_count - 3]
        recent_weights = recent.records.astype(float)
        recent_average = float((recent.mean_yield * recent_weights).sum() / recent_weights.sum())
        previous_change = None
        if not previous.empty:
            previous_weights = previous.records.astype(float)
            previous_average = float((previous.mean_yield * previous_weights).sum() / previous_weights.sum())
            if previous_average != 0:
                previous_change = (recent_average - previous_average) / abs(previous_average) * 100

        years = crop_history.year_start.astype(float)
        mean_year = float(years.mean())
        mean_yield = float(annual_values.mean())
        denominator = float(((years - mean_year) ** 2).sum())
        slope = float((((years - mean_year) * (annual_values - mean_yield)).sum() / denominator)) if denominator else 0.0
        trend_pct_per_year = slope / abs(historical_average) * 100 if historical_average else None
        cv_pct = float(annual_values.std(ddof=0) / abs(mean_yield) * 100) if mean_yield else None
        if cv_pct is None:
            stability = "Not available"
        elif cv_pct <= 25:
            stability = "Lower variation"
        elif cv_pct <= 50:
            stability = "Moderate variation"
        else:
            stability = "Higher variation"

        best = crop_history.loc[crop_history.mean_yield.idxmax()]
        worst = crop_history.loc[crop_history.mean_yield.idxmin()]
        candidates.append({
            "crop_name": str(crop_name),
            "historical_average_yield": historical_average,
            "recent_average_yield": recent_average,
            "recent_change_pct": float(previous_change) if previous_change is not None else None,
            "trend_pct_per_year": float(trend_pct_per_year) if trend_pct_per_year is not None else None,
            "variability_cv_pct": cv_pct,
            "stability": stability,
            "best_year": int(best.year_start),
            "best_year_mean_yield": float(best.mean_yield),
            "worst_year": int(worst.year_start),
            "worst_year_mean_yield": float(worst.mean_yield),
            "records": record_count,
            "years_available": year_count,
            "year_range": [int(crop_history.year_start.min()), int(crop_history.year_start.max())],
        })

    if not candidates:
        return {
            "state_name": state_name,
            "district_name": district_name,
            "season": season,
            "analysis": analysis,
            "eligible_crops": 0,
            "insufficient_crops": insufficient_crops,
            "shortlist": [],
            "message": "No crops meet the minimum record and year thresholds for a meaningful comparison.",
        }

    scores = pd.DataFrame(candidates)
    count = len(scores)
    percentile = lambda values: values.rank(pct=True) if count > 1 else values.map(lambda _: 0.5)
    recent_rank = percentile(scores.recent_change_pct).fillna(0.5)
    trend_rank = percentile(scores.trend_pct_per_year).fillna(0.5)
    stability_rank = (1 - percentile(scores.variability_cv_pct) + (1 / count if count > 1 else 0)).fillna(0.5)
    support_values = (percentile(scores.records) + percentile(scores.years_available)) / 2
    scores["advisory_score"] = (
        0.30 * recent_rank
        + 0.30 * trend_rank
        + 0.25 * stability_rank
        + 0.15 * support_values
    ) * 100

    shortlist = []
    for row in scores.sort_values(["advisory_score", "records"], ascending=False).head(limit).to_dict("records"):
        for field in ("recent_change_pct", "trend_pct_per_year", "variability_cv_pct"):
            row[field] = None if pd.isna(row[field]) else float(row[field])
        reasons = []
        if row["recent_change_pct"] is None:
            reasons.append("Recent change could not be compared because there are not three earlier observed years.")
        elif row["recent_change_pct"] > 0:
            reasons.append(f"Recent average is {row['recent_change_pct']:.1f}% above the preceding observed years.")
        else:
            reasons.append(f"Recent average changed {row['recent_change_pct']:.1f}% versus preceding observed years.")
        if row["trend_pct_per_year"] is not None:
            direction = "rising" if row["trend_pct_per_year"] > 1 else "declining" if row["trend_pct_per_year"] < -1 else "broadly flat"
            reasons.append(f"Long-run fitted trend is {direction} ({row['trend_pct_per_year']:.1f}% per year).")
        reasons.append(f"Historical variation is {row['stability'].lower()} (CV {row['variability_cv_pct']:.1f}%)." if row["variability_cv_pct"] is not None else "Stability could not be estimated from the available yields.")
        reasons.append(f"Supported by {row['records']} records across {row['years_available']} observed years.")
        row["reasons"] = reasons
        row["advisory_score"] = round(float(row["advisory_score"]), 1) if count > 1 else None
        shortlist.append(row)

    return {
        "state_name": state_name,
        "district_name": district_name,
        "season": season,
        "analysis": analysis,
        "eligible_crops": count,
        "insufficient_crops": insufficient_crops,
        "shortlist": shortlist,
        "message": None,
    }


@app.get("/api/regional/comparison")
def regional_comparison(
    state_name: str,
    crop_name: str,
    season: str | None = None,
    min_records: int = Query(8, ge=1, le=10000),
    min_years: int = Query(4, ge=3, le=12),
):
    frame = get_dataset()
    subset = frame[(frame.state_name == state_name) & (frame.crop_name == crop_name)]
    if season:
        subset = subset[subset.season == season]
    grouped = subset.groupby(["district_name", "year_start"], as_index=False).agg(
        mean_yield=("yield", "mean"), records=("yield", "size")
    )
    districts = []
    insufficient_districts = 0
    for district_name, history in grouped.groupby("district_name"):
        history = history.sort_values("year_start").reset_index(drop=True)
        record_count = int(history.records.sum())
        year_count = len(history)
        if record_count < min_records or year_count < min_years:
            insufficient_districts += 1
            continue
        annual = history.mean_yield.astype(float)
        weights = history.records.astype(float)
        historical_average = float((annual * weights).sum() / weights.sum())
        recent = history.tail(3)
        recent_average = float((recent.mean_yield * recent.records).sum() / recent.records.sum())
        years = history.year_start.astype(float)
        mean_year = float(years.mean())
        denominator = float(((years - mean_year) ** 2).sum())
        slope = float((((years - mean_year) * (annual - annual.mean())).sum() / denominator)) if denominator else 0.0
        trend = slope / abs(historical_average) * 100 if historical_average else None
        annual_mean = float(annual.mean())
        cv = float(annual.std(ddof=0) / abs(annual_mean) * 100) if annual_mean else None
        direction = "rising" if trend is not None and trend > 1 else "declining" if trend is not None and trend < -1 else "broadly flat" if trend is not None else "not available"
        latest = history.iloc[-1]
        districts.append({
            "district_name": str(district_name),
            "historical_average_yield": historical_average,
            "recent_average_yield": recent_average,
            "trend_pct_per_year": trend,
            "trend_direction": direction,
            "variability_cv_pct": cv,
            "latest_year": int(latest.year_start),
            "latest_year_mean_yield": float(latest.mean_yield),
            "records": record_count,
            "years_available": year_count,
            "year_range": [int(history.year_start.min()), int(history.year_start.max())],
        })

    districts.sort(key=lambda item: item["recent_average_yield"], reverse=True)
    return {
        "state_name": state_name,
        "crop_name": crop_name,
        "season": season,
        "min_records": min_records,
        "min_years": min_years,
        "districts_compared": len(districts),
        "insufficient_districts": insufficient_districts,
        "districts": districts,
    }


@app.get("/api/coverage")
def data_coverage(
    state_name: str | None = None,
    district_name: str | None = None,
    crop_name: str | None = None,
    season: str | None = None,
    min_records: int = Query(3, ge=1, le=1000),
):
    frame = get_dataset()
    for column, value in (("state_name", state_name), ("district_name", district_name), ("crop_name", crop_name), ("season", season)):
        if value is not None:
            frame = frame[frame[column] == value]
    if frame.empty:
        return {"min_records": min_records, "combinations": []}
    keys = ["state_name", "district_name", "crop_category", "crop_name", "season"]
    counts = frame.groupby(keys, as_index=False).agg(records=("yield", "size"))
    sparse = counts[counts.records < min_records].sort_values("records")
    return {"min_records": min_records, "combinations": sparse.to_dict(orient="records")}


@app.get("/api/model-info")
def model_information():
    try:
        with METADATA_PATH.open(encoding="utf-8") as file:
            metadata = json.load(file)
        with METRICS_PATH.open(encoding="utf-8") as file:
            metrics = json.load(file)
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=500, detail=f"Could not read model metrics: {exc}") from exc
    return {
        "selected_model": metrics.get("selected_model", metadata.get("selected_model")),
        "test_year": metrics.get("test_year", metadata.get("test_year")),
        "target": metadata.get("target"),
        "features": metadata.get("features", FEATURES),
        "production_used_as_feature": metadata.get("production_used_as_feature", False),
        "metrics": metrics.get("metrics", metadata.get("test_metrics", {})),
    }
