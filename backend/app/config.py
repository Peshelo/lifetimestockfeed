from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
UPLOAD_DIR = BASE_DIR / "uploads"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", env_prefix="BRMS_", extra="ignore")

    app_name: str = "Centralised Branch Revenue Management System"
    secret_key: str = "change-me-in-production-9f1c2a7e"
    access_token_minutes: int = 60 * 12
    database_url: str = "sqlite:///" + (BASE_DIR / "brms.db").as_posix()
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    timezone: str = "Africa/Harare"
    overdue_check_seconds: int = 60

    # Demo data is only loaded on an empty database when this is true, or from the setup wizard.
    demo_seed: bool = False

    # AI analyst (OpenAI). Leave the key empty to run the statistical analytics without narrative.
    openai_api_key: str = ""
    openai_model: str = "gpt-5.4-mini"
    openai_base_url: str = "https://api.openai.com/v1"


settings = Settings()
TZ = ZoneInfo(settings.timezone)
UPLOAD_DIR.mkdir(exist_ok=True)
