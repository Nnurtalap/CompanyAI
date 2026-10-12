from app.main import app

schema = app.openapi()
print(f"OpenAPI: {len(schema['paths'])} paths")
