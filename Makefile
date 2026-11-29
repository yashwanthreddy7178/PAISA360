PYTHON ?= python
.DEFAULT_GOAL := dev

.PHONY: setup dev stop lint typecheck test migrate seed build
setup dev stop lint typecheck test migrate seed build:
	$(PYTHON) scripts/dev.py $@
