# Камеры скорости Эстонии

Запуск: `python3 -m http.server 8137 --bind 127.0.0.1`, затем http://localhost:8137
Обновить камеры: `python3 update_cameras.py`
Тесты: `tests/run.sh` (macOS)

- Камеры: официальный слой Tark Tee; недостающие лимиты и неподтверждённые точки из OpenStreetMap (ODbL).
- Маршруты: демо-сервер OSRM. Поиск: Photon. Карта: OpenFreeMap. Для большой аудитории OSRM и Photon нужно заменить на свои или платные.
- На телефоне геолокация работает только через HTTPS.
