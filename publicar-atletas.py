"""Atualização exclusiva de issueAthleteTemporaryLogin do DH-Nordeste."""
from hashlib import sha256
from pathlib import Path
from subprocess import run, PIPE, TimeoutExpired
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from urllib.error import URLError
import json
import sys
import time

PROJECT = 'fpc-per'
REGION = 'us-central1'
FUNCTIONS = ('issueAthleteTemporaryLogin',)
SOURCE = Path(__file__).resolve().parent / 'account-recovery'
EXPECTED = {
    'index.js': 'fe1890a49ea5806cce002b35a575cb8ec0f12c3a52624c7896c4959d91b26b53',
    'package.json': '09c045e8505aba78230f4b8638a52ccf2ec9fa5b639a788af4bd23ba83d4adca',
    'package-lock.json': 'f2ccdd3a0a17044d10e520b625706f59b78aac28883eafc1a47c104ef3dfb701',
    'enrollment.js': '1cf2bc20ae3855a3345459b767184736723dc405e51bd5a7ba6db9f68ba4961e',
    'temporary-login.js': '4316b1acac57dbb2b36acf9c356cc2c896cb31aba799e6b85956906c1e03f97a',
    'athlete-season.js': '47bf735157e73c0c53c48ac273d520e609c6f156f8ce31d824f7f2f8fb5a3b62',
    'season-policy.js': '0eb9f92f70ba10b236b2f6f2655097ec61212b043426ca335c74b4e19fecc709',
}
ENV = ('DHND_RECOVERY_ADMIN_UID', 'DHND_RECOVERY_SERVICE_ACCOUNT', 'DHND_RECOVERY_DATABASE_URL')
BASE = ['--project='+PROJECT, '--region='+REGION, '--quiet']

def prepare(directory):
    for name, signature in EXPECTED.items():
        file = (SOURCE.parent if name == 'season-policy.js' else SOURCE) / name
        data = file.read_bytes()
        if sha256(data).hexdigest() != signature:
            raise SystemExit('O arquivo ' + name + ' difere da versão testada. Publicação cancelada.')
        (directory / name).write_bytes(data)

def describe(name):
    # Manter objetos inteiros na projeção para não achatar as chaves aninhadas.
    fields = ['name', 'state', 'environment', 'eventTrigger', 'buildConfig', 'serviceConfig', 'updateTime']
    command = ['gcloud','functions','describe',name,'--v2','--format=json('+','.join(fields)+')'] + BASE
    result = run(command, stdout=PIPE, stderr=PIPE, timeout=120)
    if result.returncode:
        raise SystemExit('Não foi possível consultar ' + name + '. Confira a conta e o acesso ao projeto no Google Cloud.')
    obj = json.loads(result.stdout)
    service = obj.get('serviceConfig') or {}
    settings = service.get('environmentVariables') or {}
    values = tuple(settings.get(key) for key in ENV)
    build = obj.get('buildConfig') or {}
    if (not obj.get('name','').endswith('/locations/' + REGION + '/functions/' + name)
        or obj.get('state') != 'ACTIVE' or obj.get('environment') != 'GEN_2' or obj.get('eventTrigger')
        or build.get('entryPoint') != name or build.get('runtime') != 'nodejs22'
        or not all(values[:2]) or service.get('serviceAccountEmail') != values[1]
        or not obj.get('updateTime')):
        raise SystemExit('Configuração inesperada de ' + name + '. Interrompido para revisão.')
    return values, obj['updateTime'], service.get('revision')

def ready(name):
    # A consulta não inclui CPF, credencial ou código de acesso.
    req = Request('https://' + REGION + '-' + PROJECT + '.cloudfunctions.net/' + name,
                  data=b'{"data":{"action":"athlete-season-ready"}}', headers={'Content-Type':'application/json'})
    try:
        with urlopen(req, timeout=15) as response:
            body = json.load(response)
            return (body.get('result') or body.get('data') or {}).get('seasonAccess') == 1
    except (URLError, TimeoutError, ValueError):
        return False

def publish(directory):
    before = {name:describe(name) for name in FUNCTIONS}
    for name in FUNCTIONS:
        print('Revisão anterior de', name, before[name][2] or before[name][1], flush=True)
    for name in FUNCTIONS:
        if describe(name) != before[name]:
            raise SystemExit('Outra atualização em andamento. Confira a revisão da função.')
        print('Atualizando', name, 'no projeto', PROJECT, flush=True)
        command = ['gcloud','functions','deploy',name,'--gen2','--source='+str(directory),
                   '--format=none'] + BASE
        # Não definir variáveis, conta de execução, permissões, gatilhos nem regras.
        result = run(command, stderr=PIPE, stdout=PIPE, timeout=1500)
        if result.returncode:
            raise SystemExit('Não foi possível publicar ' + name + '. Confira a revisão e o Cloud Build no console.')
        after = describe(name)
        if after[0] != before[name][0] or after[1] == before[name][1]:
            raise SystemExit('Revisão ou parâmetros não confirmados. Interrompido para conferência.')
        print('Revisão ativa de', name, after[2] or after[1], flush=True)
    for attempt in range(6):
        if all(ready(name) for name in FUNCTIONS):
            print('Função confirmada. Feche e abra o aplicativo e entre novamente com a conta de teste.')
            return
        if attempt < 5:
            time.sleep(5)
    raise SystemExit('Atualização enviada, sem confirmação da função. Verifique o painel antes de usar.')

def main(args):
    if args not in ([], ['--aplicar']):
        raise SystemExit('Use python3 publicar-atletas.py --aplicar para atualizar apenas a função dos atletas.')
    with TemporaryDirectory() as tmp:
        stage = Path(tmp)
        prepare(stage)
        print('Arquivos conferidos. Projeto', PROJECT, 'em', REGION, flush=True)
        if args:
            publish(stage)
        else:
            print('Somente validação local. Nenhuma publicação solicitada.')

if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except (OSError, TimeoutExpired, ValueError):
        raise SystemExit('Confira a instalação do gcloud, os arquivos e o estado da publicação no console.') from None
