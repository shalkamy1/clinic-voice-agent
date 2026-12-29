from collections.abc import Iterator

import pytest
from real import KEY, Clinic


@pytest.fixture
def clinic() -> Iterator[Clinic]:
    assert len(KEY) >= 32, "Run this through `npm test -- --only=ai`, which starts the API"
    copy = Clinic()
    yield copy
    copy.close()
