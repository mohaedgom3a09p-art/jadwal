from flask import Flask, jsonify, request

from .solver import generate

MAX_ROOMS = 200
MAX_COURSES = 400


def create_app():
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024

    @app.get("/health")
    def health():
        return jsonify({"ok": True, "service": "jadwal", "version": "1.0.0"})

    @app.post("/generate")
    def generate_endpoint():
        payload = request.get_json(silent=True) or {}
        rooms = payload.get("rooms")
        courses = payload.get("courses")
        if not isinstance(rooms, list) or not isinstance(courses, list):
            return jsonify({"error": "rooms and courses must be lists"}), 400
        if not rooms or not courses:
            return jsonify({"error": "need at least one room and one course"}), 400
        if len(rooms) > MAX_ROOMS or len(courses) > MAX_COURSES:
            return jsonify({"error": "too many rooms or courses"}), 400

        result = generate(payload, repair=payload.get("repair", True) is not False)
        return jsonify(
            {
                "assignments": result["assignments"],
                "unplaced": result["unplaced"],
                "report": result["report"],
            }
        )

    return app


app = create_app()


if __name__ == "__main__":
    import os

    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "8200")), debug=False)
