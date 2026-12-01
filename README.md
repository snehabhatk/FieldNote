# FieldNote – Crop Yield Estimation Using Machine Learning

FieldNote is a web application for estimating crop yield and exploring historical crop yield records. It combines a React frontend with a FastAPI service, a cleaned tabular dataset, and a saved scikit-learn pipeline.

## Project Overview

Users can select a location, season, crop, year, and cultivated area to request an estimated yield in kilograms per hectare. The site also exposes historical yield trends, crop and district comparisons, data coverage checks, model metrics, and CSV export of queried historical rows.

The application reads from the local file `backend/data/cleaned_crop_yield.csv`. It does not fetch live weather, soil, rainfall, market, or other external data.

## Problem Statement

Historical crop yield data can be difficult to interpret across locations, seasons, and crops. FieldNote provides an interface to inspect those records and a regression estimate based on crop and location context, year, and cultivated area. The estimate is a model output and should not be treated as a guaranteed harvest or a planting recommendation.

## Objectives

- Estimate yield per hectare from the input fields supported by the saved model.
- Allow exploration of observed annual yields by location, crop, and season.
- Summarize historical crop and district performance using the records in the local dataset.
- Make the selected model's held-out test metrics visible in the application.

## Key Features of the Website

- **Overview:** dataset coverage summary and a model performance snapshot.
- **Yield prediction:** submits location, crop, season, year, and area to the backend; displays estimated yield per hectare. The UI also derives an estimated total from predicted yield multiplied by area, clearly labeling it as an estimate.
- **Historical crop advisory:** ranks eligible crops using historical recent performance, trend, variability, and record/year support. Its scores are relative to the selected location and season, not probabilities or agronomic recommendations.
- **Crop explorer:** compares annual mean yields for selected crops in a district.
- **Regional insights:** loads crop trends, identifies sparse combinations, and compares district histories.
- **Model insights:** displays saved test metrics and model metadata.
- **Reports:** exports the currently loaded historical query rows as CSV; the API does not generate PDF reports or raw dataset downloads.

## Machine Learning Approach

### Learning task and estimator

The project uses **supervised regression**: the target is the numeric `yield` column, and the saved selected estimator is an **Extra Trees** pipeline (`backend/models/best_yield_pipeline.joblib`). The metadata identifies the estimator as `Extra trees`.

The features supplied to the pipeline are:

| Feature | Type in metadata |
| --- | --- |
| `state_name` | Categorical |
| `district_name` | Categorical |
| `season` | Categorical |
| `crop_category` | Categorical |
| `crop_name` | Categorical |
| `year_start` | Numeric |
| `area` | Numeric |

`production` is not an input feature. The API validates that the selected state, district, season, category, and crop combination exists in the dataset before making a prediction.

### Dataset

The backend loads `backend/data/cleaned_crop_yield.csv`, a cleaned CSV with columns `year_start`, `state_name`, `district_name`, `season`, `crop_category`, `crop_name`, `area`, and `yield`. The model metadata records training years **2013–2022**, validation year **2023**, and test year **2024**. The API derives overview counts and coverage from the dataset at runtime. No external or live data source is configured in the inspected application code.

### Other algorithms in the comparison artifact

`backend/artifacts/model_comparison.csv` lists Extra Trees, Ridge regression, Random forest, and a Median baseline. This artifact does not establish a verified evaluation split in the current project; its numbers are therefore not presented as comparable held-out test results here. The verified production model and test metrics below come from `test_metrics.json` and `model_metadata.json`.

## Model Evaluation and Performance Metrics

The selected Extra Trees model was evaluated on the **2024 test year**. Values below are from `backend/artifacts/test_metrics.json`.

| Metric | Recorded value | Interpretation |
| --- | ---: | --- |
| MAE | 950.67 kg/ha | Mean absolute error: average absolute difference between predicted and observed yield. |
| RMSE | 6,320.12 kg/ha | Root mean squared error: squares errors before averaging, so larger misses have more influence. |
| R² | 0.7993 | Coefficient of determination on the test set; indicates variance explained relative to a constant-mean baseline. It is not percent accuracy. |

The notably larger RMSE than MAE indicates that some test errors are much larger than the average absolute error. These metrics describe the recorded 2024 test set and do not guarantee performance for future years or every crop/location combination.

## Technology Stack

| Layer | Technologies verified in project files |
| --- | --- |
| Frontend | React 19, Vite 8, JavaScript, CSS |
| Backend | Python, FastAPI, Uvicorn, Pydantic |
| Machine learning and data processing | scikit-learn, pandas, joblib |
| Data and artifacts | CSV dataset and evaluation artifacts; serialized `.joblib` model pipeline |

Frontend dependencies and scripts are defined in `frontend/package.json`; backend dependencies are listed in `backend/requirements.txt`.

## Project Architecture

```text
Browser
  └─ React + Vite frontend (http://localhost:5173)
       └─ HTTP requests to http://127.0.0.1:8000/api
            └─ FastAPI application (backend/app/main.py)
                 ├─ cleaned dataset (backend/data/cleaned_crop_yield.csv)
                 ├─ saved model pipeline (backend/models/best_yield_pipeline.joblib)
                 └─ metadata and metrics (backend/artifacts/)
```

The frontend's API base URL is hard-coded as `http://127.0.0.1:8000/api` in `frontend/src/App.jsx`. The backend enables CORS for Vite development origins `http://localhost:5173` and `http://127.0.0.1:5173`.

## Folder Structure

```text
CropYieldPlatform/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── config.py
│   │   ├── main.py
│   │   └── schemas.py
│   ├── artifacts/
│   │   ├── model_comparison.csv
│   │   ├── model_metadata.json
│   │   ├── test_metrics.json
│   │   └── test_predictions.csv
│   ├── data/
│   │   └── cleaned_crop_yield.csv
│   ├── models/
│   │   └── best_yield_pipeline.joblib
│   └── requirements.txt
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   ├── index.css
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
└── README.md
```

`frontend/README.md` is the original Vite template README and is separate from this root project README.

## Installation and Setup

### Prerequisites

- Windows PowerShell
- Python 3.10 or later (the dependency files use current FastAPI, pandas, and scikit-learn version ranges)
- Node.js and npm

Run the backend and frontend in separate PowerShell terminals from the project root.

### Backend setup and execution

Create a virtual environment at the repository root, activate it, and install the backend requirements:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
```

If PowerShell blocks activation under the current policy, activate the environment from Command Prompt with `.venv\Scripts\activate.bat`, or invoke its interpreter directly as `.venv\Scripts\python.exe`.

Start the API from the project root:

```powershell
python -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

The API is available at `http://127.0.0.1:8000`; FastAPI's interactive documentation is at `http://127.0.0.1:8000/docs`.

### Frontend setup and execution

In a second PowerShell terminal, install the locked dependencies and start the Vite development server:

```powershell
Set-Location frontend
npm ci
npm run dev
```

Open the local URL printed by Vite, normally `http://localhost:5173`. Keep the backend running at port 8000 while using the frontend.

Optional frontend package scripts include `npm run build`, `npm run lint`, and `npm run preview` (run from `frontend`).

## API Overview

All application endpoints are defined in `backend/app/main.py` and are prefixed with `/api`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Basic health status. |
| `GET` | `/api/overview` | Dataset row/column, year, and distinct geography/crop/category/season counts. |
| `GET` | `/api/options` | Valid state, district, crop, category, and season choices; accepts optional `state_name` to scope districts. |
| `POST` | `/api/predict` | Predicts yield per hectare from the validated `PredictionInput` fields. |
| `GET` | `/api/historical/comparison` | Annual mean yield and record counts for one or more crops at a state/district; optional season. |
| `GET` | `/api/historical/trend` | Annual mean yield and record counts for one crop at a state/district; optional season. |
| `GET` | `/api/advisory` | Historical crop shortlist for a state, district, and season; query parameters control minimum records/years and result limit. |
| `GET` | `/api/regional/comparison` | Compares eligible district histories for a state and crop; optional season and thresholds. |
| `GET` | `/api/coverage` | Lists crop/location/season combinations below a configurable record count. |
| `GET` | `/api/model-info` | Selected model, feature list, test year, and saved metrics. |

For exact parameter types, validation, and request/response schemas, use the interactive docs at `/docs` while the backend is running. A prediction body contains `state_name`, `district_name`, `season`, `crop_category`, `crop_name`, `year_start`, and positive `area`.

## Limitations and Future Enhancements

### Current limitations

- Predictions and historical analyses rely on the bundled cleaned dataset and saved model; the code does not connect to live weather, soil, rainfall, market, irrigation, or other external feeds.
- Predictions for years outside the dataset's 2013–2024 coverage are extrapolations; the frontend flags them as outside the observed range.
- Historical comparisons and the advisory summarize recorded yield history only. They do not account for agronomic conditions, costs, prices, or profitability.
- The advisory score is a relative ranking among eligible crops for the chosen location and season; it is not a probability or definitive planting recommendation.
- Model metrics are from one recorded test year (2024). They do not establish expected accuracy for future years or all subgroups.
- The comparison CSV is present, but the project artifacts do not verify its evaluation split, so it should not be used to claim a direct algorithm comparison.

### Possible future enhancements

- Add documented, validated temporal and subgroup evaluation across additional held-out years and report the protocol with the metrics.
- Add data provenance, update/version information, and coverage summaries that help users interpret sparse crop/location records.
- If reliable sources become available, integrate weather or soil context with clear provenance and retrain/evaluate the model for those inputs.
- Add API configuration through environment settings and deployment guidance for production environments.
