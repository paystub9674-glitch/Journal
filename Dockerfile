# Journal을 검사하고 웹판을 만드는 환경. 어디서 돌려도 같은 버전의 도구를 쓴다. GitHub에 올릴 때마다 이것으로 검사하고 게시한다.
#
#   docker build --target check .          타입, ESLint, 파이썬, 취약점, 단위 시험
#   docker build --output dist .           위의 검사를 모두 통과했을 때만 웹판을 dist 폴더에 만든다
#
# 안드로이드 앱은 서명 열쇠가 있는 곳에서 따로 만든다(README).
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS node

FROM python:3.13.18-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7 AS tools
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && useradd --create-home node \
 && install -d -o node -g node /journal /opt/py
# 여기부터는 관리자 권한 없이 돈다
USER node
WORKDIR /journal
ENV PATH=/opt/py/bin:$PATH PYTHONDONTWRITEBYTECODE=1 NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
COPY --chown=node tools/lint/requirements.txt tools/lint/
RUN python3 -m venv /opt/py && pip install --no-cache-dir --disable-pip-version-check --require-hashes -r tools/lint/requirements.txt
# 내려받은 꾸러미가 설치하면서 무엇을 실행하지 못하게 한다
COPY --chown=node package.json package-lock.json .npmrc ./
COPY --chown=node tools/lint/package.json tools/lint/package-lock.json tools/lint/
RUN npm ci --ignore-scripts --no-audit && npm ci --ignore-scripts --no-audit --prefix tools/lint

FROM tools AS check
COPY --chown=node . .
RUN npm run types && npm run lint && npm run lint:py
RUN npm run safe
RUN npm test

FROM check AS build
RUN npm run build

FROM scratch AS web
COPY --from=build /journal/dist /
