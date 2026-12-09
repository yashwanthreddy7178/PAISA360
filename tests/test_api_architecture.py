"""Enforce the backend layout and ADR-001 import boundaries in the installed package.

Every feature is one package under `modules/` (PFA1-133). The package root and
`persistence/` hold only code that every feature shares, so a feature's routes, rules and
storage can't drift back to the top level. The `domain/`, `application/`, `infrastructure/`
and `presentation/` layers are frozen: only the features in FROZEN_LAYERS have them, and
only the ones listed there. Each layer may import only the layers in LAYER_DEPENDENCIES.
"""

import ast
import unittest
from collections.abc import Iterator
from importlib.util import resolve_name
from pathlib import Path
from sys import stdlib_module_names

from paisa360_api import modules

MODULES_PACKAGE = "paisa360_api.modules"
SHARED_ROOT = {
    "__init__",
    "api_types",
    "auth",
    "config",
    "decimals",
    "dependencies",
    "errors",
    "health",
    "main",
    "unit_of_work",
    "worker",
}
SHARED_PACKAGES = {"modules", "persistence"}
SHARED_PERSISTENCE = {"__init__", "database", "models", "unit_of_work"}
LAYER_DEPENDENCIES = {
    "domain": {"domain"},
    "application": {"application", "domain"},
    "infrastructure": {"infrastructure", "application", "domain"},
    "presentation": {"presentation", "application", "domain"},
}
# The layers these features already had when the layers were frozen. No other feature adds
# layers, and these don't add new ones. Flattening a layer away is fine: drop it here too.
FROZEN_LAYERS = {
    "accounts": {"domain", "application", "infrastructure", "presentation"},
    "ledger": {"domain", "application", "infrastructure"},
    "transactions": {"domain", "application", "infrastructure"},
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


def python_modules(folder: Path) -> set[str]:
    return {path.stem for path in folder.glob("*.py")}


def packages(folder: Path) -> list[Path]:
    return sorted(path.parent for path in folder.glob("*/__init__.py"))


class ApiArchitectureTest(unittest.TestCase):
    def setUp(self) -> None:
        self.modules = Path(next(iter(modules.__path__)))
        self.root = self.modules.parent

    def test_package_root_holds_only_shared_code(self) -> None:
        self.assertEqual(
            python_modules(self.root),
            SHARED_ROOT,
            "Put feature code in its package under modules/, not at the package root.",
        )
        self.assertEqual({package.name for package in packages(self.root)}, SHARED_PACKAGES)

    def test_persistence_holds_only_shared_database_code(self) -> None:
        self.assertEqual(
            python_modules(self.root / "persistence"),
            SHARED_PERSISTENCE,
            "Put a feature's storage code in its package under modules/.",
        )

    def test_every_feature_is_one_described_package(self) -> None:
        self.assertEqual(python_modules(self.modules), {"__init__"})
        features = packages(self.modules)
        self.assertGreater(len(features), 10)
        for feature in features:
            with self.subTest(feature=feature.name):
                docstring = ast.get_docstring(
                    ast.parse((feature / "__init__.py").read_text(encoding="utf-8"))
                )
                self.assertTrue(docstring, "Describe the feature in its __init__.py.")
                for folder in feature.rglob("*"):
                    if folder.is_dir() and folder.name != "__pycache__":
                        self.assertTrue((folder / "__init__.py").is_file(), str(folder))

    def test_no_feature_adds_layers(self) -> None:
        for feature in packages(self.modules):
            with self.subTest(feature=feature.name):
                layers = {layer for layer in LAYER_DEPENDENCIES if (feature / layer).is_dir()}
                added = sorted(layers - FROZEN_LAYERS.get(feature.name, set()))
                self.assertEqual(
                    added,
                    [],
                    f"Layers are frozen, so {feature.name} can't add {', '.join(added)}. "
                    "Put the code in a plain module in the feature package, such as routes.py.",
                )

    def test_installed_feature_modules_follow_layer_boundaries(self) -> None:
        root = self.modules
        self.assertTrue((root / "accounts/application/ports.py").is_file())
        self.assertTrue((root / "ledger/application/ports.py").is_file())

        violations = []
        for feature in packages(root):
            for layer in LAYER_DEPENDENCIES:
                layer_root = feature / layer
                if not layer_root.is_dir():
                    continue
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
