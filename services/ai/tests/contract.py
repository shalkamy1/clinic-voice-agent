"""Checks requests and answers against docs/openapi.yaml, so the fake API cannot drift from it."""

import re
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).resolve().parents[3]
_URI = "urn:clinic-openapi"


class ContractError(AssertionError):
    """A request or an answer breaks the contract."""


@lru_cache
def document() -> dict[str, Any]:
    data: dict[str, Any] = yaml.safe_load((ROOT / "docs" / "openapi.yaml").read_text(encoding="utf-8"))
    return data


@lru_cache
def _validator(pointer: str) -> Draft202012Validator:
    resource: Resource[Any] = DRAFT202012.create_resource(document())
    registry: Registry[Any] = Registry().with_resource(_URI, resource)
    return Draft202012Validator(
        {"$ref": f"{_URI}#{pointer}"}, registry=registry, format_checker=FormatChecker()
    )


def _escape(part: str) -> str:
    return part.replace("~", "~0").replace("/", "~1")


def find_operation(method: str, path: str) -> tuple[str, str, dict[str, Any]]:
    """The template path, its pointer and the operation."""
    for template, item in document()["paths"].items():
        pattern = re.sub(r"\{[^}]+\}", "[^/]+", template)
        if re.fullmatch(pattern, path) and method.lower() in item:
            return template, f"/paths/{_escape(template)}/{method.lower()}", item[method.lower()]
    raise ContractError(f"{method} {path} is not in the contract")


def problems(pointer: str, value: Any) -> list[str]:
    return [f"{error.json_path}: {error.message}" for error in _validator(pointer).iter_errors(value)]


def request_problems(method: str, path: str, body: Any) -> list[str]:
    _, pointer, _ = find_operation(method, path)
    return problems(f"{pointer}/requestBody/content/application~1json/schema", body)


def check_answer(method: str, path: str, status: int, body: Any) -> None:
    _, pointer, operation = find_operation(method, path)
    if status >= 400:
        found = problems("/components/schemas/Error", body)
        codes = {code for group in operation["x-error-codes"].values() for code in group}
        code = body["error"]["code"]
        if code not in codes | {"validation_failed", "internal_error"}:
            found.append(f"{code} is not an error of this operation")
    else:
        response = operation["responses"].get(str(status))
        if response is None:
            raise ContractError(f"{method} {path} cannot answer {status}")
        where = response["$ref"].removeprefix("#") if "$ref" in response else f"{pointer}/responses/{status}"
        found = problems(f"{where}/content/application~1json/schema", body)
    if found:
        raise ContractError(f"{method} {path} {status}: {found}")
