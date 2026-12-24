# brain3d — Architecture

```mermaid
graph TD
    Browser[Browser Three.js] -->|WebSocket| B3D[brain3d :8888]
    B3D -->|HTTP| Core[onyx-core :8050]
    B3D -->|HTTP| Infra[onyx-infra :8053]
    B3D -->|Subscribe| Redis[(Redis :6379)]
    Core -->|Publish| Redis
```
