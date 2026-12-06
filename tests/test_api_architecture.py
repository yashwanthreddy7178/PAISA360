"""Enforce ADR-001 import boundaries in the installed backend package."""

import ast
import unittest
from collections.abc import Iterator
from importlib.util import resolve_name
from pathlib import Path
from sys import stdlib_module_names

from paisa360_api import modules

MODULES_PACKAGE = "paisa360_api.modules"
LAYER_DEPENDENCIES = {
    "domain": {"domain"},
    "application": {"application", "domain"},
    "infrastructure": {"infrastructure", "application", "domain"},
    "presentation": {"presentation", "application", "domain"},
}


def imported_modules(source: str, package: str) -> Iterator[tuple[int, str]]:
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name
        elif isinstance(node, ast.ImportFrom):
            target = node.module or ""
            if node.level:
                target = resolve_name("." * node.level + target, package)
            if target in {"paisa360_api", MODULES_PACKAGE} or (
                target.startswith(MODULES_PACKAGE + ".") and target.count(".") == 2
            ):
                for alias in node.names:
                    yield node.lineno, f"{target}.{alias.name}"
            else:
                yield node.lineno, target


def permits_import(feature: str, layer: str, target: str) -> bool:
    if target.startswith(MODULES_PACKAGE + "."):
        parts = target.split(".")
        return len(parts) >= 4 and parts[2] == feature and parts[3] in LAYER_DEPENDENCIES[layer]
    if layer in {"domain", "application"}:
        return target.split(".")[0] in stdlib_module_names or target == "__future__"
    return True


class ApiArchitectureTest(unittest.TestCase):
    def test_installed_feature_modules_follow_layer_boundaries(self) -> None:
        root = Path(next(iter(modules.__path__)))
        self.assertTrue((root / "accounts/application/ports.py").is_file())
        self.assertTrue((root / "ledger/application/ports.py").is_file())

        violations = []
        for feature in sorted(root.iterdir()):
            if not (feature / "__init__.py").is_file():
                continue
            for layer in LAYER_DEPENDENCIES:
                layer_root = feature / layer
                self.assertTrue((layer_root / "__init__.py").is_file(), str(layer_root))
                for path in sorted(layer_root.rglob("*.py")):
                    relative = path.relative_to(root)
                    package = ".".join((MODULES_PACKAGE, *relative.parts[:-1]))
                    for line, target in imported_modules(path.read_text(encoding="utf-8"), package):
                        if not permits_import(feature.name, layer, target):
                            violations.append(f"{relative}:{line} imports {target}")

        self.assertEqual(violations, [], "\n".join(violations))

    def test_boundary_checks_reject_framework_and_sibling_adapters(self) -> None:
        examples = (
            ("domain", "import fastapi", False),
            ("domain", "from plaid.api import plaid_api", False),
            ("domain", "from decimal import Decimal", True),
            ("domain", "from .. import application", False),
            ("application", "from ..domain import entities", True),
            ("application", "from ..infrastructure import repository", False),
            ("presentation", "from ..infrastructure import repository", False),
            ("infrastructure", "from paisa360_api.modules import ledger", False),
            ("infrastructure", "from paisa360_api.modules.ledger.application import ports", False),
        )
        for layer, source, allowed in examples:
            with self.subTest(source=source, layer=layer):
                package = f"{MODULES_PACKAGE}.accounts.{layer}"
                targets = [target for _, target in imported_modules(source, package)]
                self.assertEqual(len(targets), 1)
                self.assertEqual(permits_import("accounts", layer, targets[0]), allowed)
