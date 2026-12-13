import os


SECRET_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'secrets')


def load_mysql_credential(name):
    path = os.getenv(f'MYSQL_{name}_FILE', os.path.join(SECRET_DIR, f'mysql_{name.lower()}'))
    with open(path, encoding='utf-8') as file:
        credential = file.read().rstrip('\r\n')
    if not credential.strip():
        raise ValueError(f'MYSQL_{name}_FILE must point to a nonempty credential file')
    return credential
