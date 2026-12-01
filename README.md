# 현장 시야 · PPE 모니터링

YOLOX 탐지 결과(보호구 착용 상태)를 백엔드에서 받아 보여주고, 탐지 PC가 박스를 그린 영상을 그대로 띄우는 프론트엔드입니다.

- 왼쪽: 탐지 영상(탐지 스크립트가 내보내는 화면), 실행 모드, 모니터링 시작/중지
- 오른쪽: 현재 착용 상태 4종(헬멧·조끼·장갑·고글), 항목별 착용/미착용 점수, 최근 60분 위반 횟수
- 하단: 판정이 바뀔 때마다 서버에 저장된 탐지 기록과 연결 상태

600px 이상에서는 카메라와 결과를 좌우로 표시하고, 작은 휴대폰 화면에서는 위아래로 배치합니다.

## 시스템 아키텍처

![PPE 탐지 시스템 아키텍처](docs/architecture.png)

탐지는 브라우저가 아니라 탐지 PC의 `demo_arduino_db.py`(YOLOX)가 수행합니다.
프론트는 백엔드에 저장된 결과를 1초마다 조회해서 보여주기만 합니다. 영상은 서버로 보내지 않습니다.
원본은 `docs/architecture.drawio`입니다. [draw.io](https://app.diagrams.net)에서 열어 수정한 뒤 File > Export as > PNG로 다시 내보내면 됩니다.
흰 배경 문서에는 `docs/architecture-light.png`를 쓰면 됩니다. 판정 방식, API 목록, 신호 형식까지 적은 상세 버전은 `docs/architecture-detail.png`입니다.

## 실행

백엔드 저장소의 README대로 MySQL과 백엔드(`:8000`)를 먼저 띄웁니다. 그 다음 이 폴더에서 아래 중 하나를 실행합니다.
별도 패키지 설치(`npm install`)는 필요 없습니다.

```bash
python serve.py                          # Python 만 있을 때 (캐시를 막아 줌)
node server.cjs                          # Node.js 가 있을 때 (npm run dev 와 같음)
```

브라우저에서 http://localhost:5173 에 접속합니다. 종료는 실행한 터미널에서 Ctrl+C 입니다.

탐지 영상까지 보려면 탐지 PC에서 스크립트를 `--stream-port` 옵션과 함께 실행합니다.
거울 모드는 카메라 번호로 자동 정해집니다 (0번 내장 카메라만 반전, 폰 카메라는 그대로). 폰을 쓸 때는 `--cam 1`처럼 번호만 바꿉니다.

```bash
python demo_arduino_db.py --port /dev/cu.usbmodem1101 --api http://localhost:8000 --stream-port 8090
```

브라우저가 웹캠을 직접 여는 것이 아니라, 스크립트가 박스와 판정을 그린 화면을 MJPEG(`http://탐지PC:8090/stream`)으로 받아 보여줍니다.
그래서 OpenCV 창과 웹 화면이 똑같이 보이고, 카메라를 두 프로그램이 동시에 열려고 해서 생기는 충돌도 없습니다.
`python -m http.server`로 띄우면 브라우저가 옛 파일을 캐시에서 계속 쓸 수 있습니다. 그때는 Cmd+Shift+R(Windows는 Ctrl+F5)로 강력 새로고침합니다.

### 주소 옵션

| 쿼리 | 기본값 | 예 |
| --- | --- | --- |
| `api` | 페이지를 연 호스트의 8000 포트 | `http://localhost:5173/?api=http://192.168.0.10:8000` |
| `camera` | `cam01` | `http://localhost:5173/?camera=cam02` |
| `stream` | 페이지를 연 호스트의 8090 포트 | `http://localhost:5173/?stream=http://192.168.0.20:8090` |

백엔드가 다른 PC에서 돌고 있으면 `api`로, 탐지 스크립트가 다른 PC에서 돌고 있으면 `stream`으로 그 PC의 주소를 지정합니다.

## 사용

- 실시간 (백엔드): 페이지를 열면 자동으로 모니터링을 시작합니다. 백엔드가 꺼져 있으면 오른쪽 위에 "백엔드 연결 끊김"이 표시되고 1초마다 재시도합니다.
- 아직 기록이 없으면 "탐지 결과 대기"로 표시됩니다. 탐지 스크립트를 `--api` 옵션과 함께 실행하세요.
- 테스트 데이터: 백엔드 없이 화면만 확인하는 모드입니다. 응답 형식은 실제 API와 같고 수치는 예시입니다.
- 탐지 영상: 3초마다 영상 서버(`/health`)를 확인해서, 스크립트가 켜지면 자동으로 영상을 붙이고 꺼지면 "연결 대기"로 돌아갑니다. 영상은 백엔드를 거치지 않고 탐지 PC에서 브라우저로 바로 옵니다.

판정은 바뀔 때만 서버에 기록되므로, 값이 오래 그대로면 상태 변화가 없거나 탐지 스크립트가 멈춘 것입니다.

## 사용하는 백엔드 API

| Method | Path | 화면 |
| --- | --- | --- |
| GET | `/api/status/latest?camera_id=cam01` | 현재 착용 상태 (1초마다). 기록이 없으면 404 |
| GET | `/api/signals?camera_id=cam01&limit=20` | 탐지 기록 (처음 열 때, 판정이 바뀔 때) |
| GET | `/api/stats?minutes=60&camera_id=cam01` | 최근 60분 위반 횟수 (10초마다) |

응답 형식은 백엔드 README와 http://localhost:8000/docs 를 참고합니다.

## 탐지 대상

| 화면 이름 | 키 | 신호 자리 |
| --- | --- | --- |
| 안전모(헬멧) | `helmet` | 1번째 |
| 안전조끼 | `vest` | 2번째 |
| 장갑 | `gloves` | 3번째 |
| 고글 | `goggles` | 4번째 |
| 안전화 | `boots` | 5번째 |

신호는 5자리 문자열이고 `'1'`이 미착용(위반), `'0'`이 정상입니다. 예: `10100` = 헬멧·장갑 미착용.
모델(`best_A.pt`, 이전 `e11_5_deploy.pth`)은 helmet, no-helmet, vest, no-vest, gloves, no-gloves, goggles, no-goggles, boots, no-boots, person 11종을 탐지합니다.
탐지 스크립트가 항목별로 착용·미착용 클래스 중 점수가 높은 쪽을 판정으로 삼고, 그 점수를 `scores`로 함께 보냅니다.
사람(person) 수는 백엔드에 기록하지 않아 화면에 없습니다. 안전화 자리를 추가하기 전의 기록은 4자리인데, API가 뒤를 `0`으로 채워서 돌려줍니다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 대시보드 화면 |
| `styles.css` | 스타일과 반응형 좌우 배치 |
| `app.js` | 백엔드 폴링, 탐지 영상 연결, 테스트 데이터, 탐지 기록 |
| `serve.py`, `server.cjs` | 로컬 미리보기 서버 (Python / Node, 모델 서버 아님) |
| `package.json` | 실행 명령 |
| `docs/architecture.drawio`, `.png`, `-light.png` | 시스템 아키텍처 도식도 (draw.io 원본, 검은 배경, 흰 배경) |
| `docs/architecture-detail.drawio`, `.png` | 상세 구조도 (보고서 부록용) |
