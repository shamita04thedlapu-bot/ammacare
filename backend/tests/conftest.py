import os

os.environ["MOCK"] = "true"  # tests never call real APIs, whatever .env says
