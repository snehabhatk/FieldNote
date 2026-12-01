from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATA_PATH = BACKEND_DIR / "data" / "cleaned_crop_yield.csv"
MODEL_PATH = BACKEND_DIR / "models" / "best_yield_pipeline.joblib"
METADATA_PATH = BACKEND_DIR / "artifacts" / "model_metadata.json"
METRICS_PATH = BACKEND_DIR / "artifacts" / "test_metrics.json"
FEATURES = [
    "state_name",
    "district_name",
    "season",
    "crop_category",
    "crop_name",
    "year_start",
    "area",
]
