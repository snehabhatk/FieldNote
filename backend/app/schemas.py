from pydantic import BaseModel, ConfigDict, Field


class PredictionInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    state_name: str = Field(min_length=1)
    district_name: str = Field(min_length=1)
    season: str = Field(min_length=1)
    crop_category: str = Field(min_length=1)
    crop_name: str = Field(min_length=1)
    year_start: int = Field(ge=1900, le=2100)
    area: float = Field(gt=0, allow_inf_nan=False)
