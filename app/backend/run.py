from __future__ import annotations

import argparse

import uvicorn


def main() -> None:
    parser = argparse.ArgumentParser(description="启动表格汇报 Web 服务")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8020)
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()
    uvicorn.run(
        "deck.main:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
        reload_dirs=["deck"] if args.reload else None,
        log_level="info",
    )


if __name__ == "__main__":
    main()
