.DEFAULT_GOAL := help

.PHONY: help build up down restart rebuild logs

help: ## Show this help menu
	@echo "Usage: make [target]"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-15s %s\n", $$1, $$2}'

build: ## Build containers (no cache)
	docker compose build --no-cache

up: ## Start containers (detached, with build)
	docker compose up -d --build

down: ## Stop and remove containers
	docker compose down

restart: down up ## Restart containers

rebuild: down build ## Stop, rebuild containers (no cache), and start
	docker compose up -d

logs: ## Follow container logs
	docker compose logs -f
