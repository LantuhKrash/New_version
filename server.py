"""Локальный HTTP-сервер сайта с доставкой обращений по SMTP."""
import argparse
import sys
from contextlib import contextmanager
from email.message import EmailMessage
from getpass import getpass
import json
import os
import re
import smtplib
import ssl
import webbrowser
from zipfile import BadZipFile, ZipFile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from mimetypes import guess_type
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
SITE = ROOT
SITE_FILES = {'index.html', 'style.css', 'app.js', 'contacts.js', 'header.js',
              'prices.html', 'prices.css', 'prices.js'}
REQUEST_PATH = '/api/request'
DEFAULT_SENDER = 'c75146511@gmail.com'
DEFAULT_RECIPIENT = DEFAULT_SENDER
MAX_REQUEST_BYTES = 16_384
MIME = {'.js': 'application/javascript', '.woff': 'font/woff', '.webp': 'image/webp',
        '.svg': 'image/svg+xml', '.css': 'text/css', '.html': 'text/html'}


def resolve_asset(url):
    path = unquote(urlsplit(url).path)
    if path.startswith('/dist/'):
        path = path[5:]
    if path == '/':
        path = '/index.html'
    parts = path.split('/')[1:]
    if any(not part or part.startswith('.') or '\\' in part or ':' in part for part in parts):
        return None
    if parts[0] != 'assets' and (len(parts) != 1 or parts[0] not in SITE_FILES):
        return None
    target = SITE.joinpath(*parts).resolve()
    if SITE not in target.parents or not target.is_file():
        return None
    return target


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        target = resolve_asset(self.path)
        if target is None:
            self.send_error(404)
            return
        data = target.read_bytes()
        mime = MIME.get(target.suffix.lower()) or guess_type(target.name)[0] or 'application/octet-stream'
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    do_HEAD = do_GET

    def reply(self, status, message):
        data = json.dumps({'message': message}, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path != REQUEST_PATH:
            return self.reply(404, 'Адрес отправки не найден.')
        port = self.server.server_port
        if self.headers.get('Origin') not in {f'http://127.0.0.1:{port}', f'http://localhost:{port}'}:
            return self.reply(403, 'Откройте сайт через адрес локального сервера.')
        if self.headers.get_content_type() != 'application/json' or self.headers.get('Transfer-Encoding'):
            return self.reply(415, 'Неверный формат обращения.')
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= MAX_REQUEST_BYTES:
                return self.reply(413, 'Недопустимый размер обращения.')
            self.connection.settimeout(10)
            fields = parse_request(self.rfile.read(length))
        except (ValueError, TimeoutError):
            return self.reply(400, 'Проверьте имя, телефон и длину обращения.')
        if not self.server.mail_settings:
            return self.reply(503, 'Почта не подключена. Запустите Check-mail.bat в папке сайта, чтобы проверить вход в Gmail.')
        try:
            send_request(fields, self.server.mail_settings)
        except smtplib.SMTPAuthenticationError as error:
            return self.reply(502, auth_error(error))
        except smtplib.SMTPRecipientsRefused:
            return self.reply(502, 'Gmail отклонил адрес получателя. Проверьте адрес в настройках.')
        except smtplib.SMTPResponseException as error:
            return self.reply(502, f'Gmail отклонил отправку (код SMTP {error.smtp_code}).')
        except MailConnectionError as error:
            return self.reply(502, str(error))
        except (smtplib.SMTPException, OSError, ValueError) as error:
            self.log_error('Gmail send_message: %s', type(error).__name__)
            return self.reply(502, 'Связь с Gmail прервалась во время отправки. Перед повтором проверьте папку «Отправленные» в Gmail.')
        return self.reply(200, 'Обращение принято почтовым сервером.')


def parse_request(raw):
    payload = json.loads(raw.decode('utf-8'))
    limits = {'person': 80, 'phone': 26, 'subject': 200, 'question': 1500}
    if not isinstance(payload, dict) or set(payload) != set(limits):
        raise ValueError('Invalid fields')
    for key, limit in limits.items():
        value = payload[key]
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError('Invalid field length')
        value.encode('utf-8')
        payload[key] = value.strip()
    if not any(char.isalpha() for char in payload['person']):
        raise ValueError('Invalid name')
    phone = payload['phone']
    if not re.fullmatch(r'\+?[0-9 ()-]+', phone) or not 7 <= sum(c.isdigit() for c in phone) <= 15:
        raise ValueError('Invalid phone')
    return payload


class MailConnectionError(Exception):
    pass


def read_mail_settings(folder):
    config = folder / '.env'
    archive_path = folder / 'Сайт.zip'
    if config.is_file():
        source = config.read_text(encoding='utf-8-sig')
    elif archive_path.is_file():
        with ZipFile(archive_path) as archive:
            entries = [item for item in archive.infolist() if Path(item.filename).name == '.env']
            if len(entries) != 1 or entries[0].file_size > 16_384:
                raise ValueError('В старом архиве не найден однозначный файл .env.')
            source = archive.read(entries[0]).decode('utf-8-sig')
    else:
        return None

    values = {}
    for line in source.splitlines():
        key, separator, value = line.strip().partition('=')
        if separator and not key.startswith('#'):
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            values[key.strip()] = value

    host = values.get('SMTP_HOST', 'smtp.gmail.com').strip().lower()
    security = values.get('SMTP_SECURITY', 'ssl').strip().lower()
    port = values.get('SMTP_PORT', '465' if security == 'ssl' else '587').strip()
    user = values.get('SMTP_USER', '').strip()
    sender = values.get('SMTP_FROM', '').strip() or user
    password = clean_password(values.get('SMTP_PASSWORD', ''))
    if (host != 'smtp.gmail.com' or (security, port) not in {('ssl', '465'), ('starttls', '587')}
            or user.lower() != DEFAULT_SENDER or sender.lower() != DEFAULT_SENDER or not password):
        raise ValueError('В старых настройках ожидается защищённый SMTP для c75146511@gmail.com и пароль приложения.')
    return host, int(port), security, user, password, sender


def manual_mail_settings(password):
    return 'smtp.gmail.com', 465, 'ssl', DEFAULT_SENDER, clean_password(password), DEFAULT_SENDER


def send_request(fields, settings):
    host, port, security, user, password, sender = settings
    recipient = DEFAULT_RECIPIENT
    message = EmailMessage()
    message['From'] = sender
    message['To'] = recipient
    message['Subject'] = 'Новое обращение к юристу с сайта'
    message.set_content(
        f"Имя: {fields['person']}\nТелефон: {fields['phone']}\n"
        f"Тема: {fields['subject'] or 'Не выбрана'}\n\n"
        f"{fields['question'] or 'Описание не указано.'}"
    )
    with gmail(settings) as smtp:
        refused = smtp.send_message(message)
        if refused:
            raise smtplib.SMTPRecipientsRefused(refused)


def clean_password(value):
    return ''.join(value.split())


def auth_error(error):
    code = error.smtp_code
    if code == 534:
        return 'Gmail требует дополнительного подтверждения (534). Проверьте двухэтапную аутентификацию и пароль приложения.'
    if code == 535:
        return 'Gmail отклонил вход (535). Проверьте аккаунт и пароль приложения Google. Письмо не отправлено.'
    if 400 <= code < 500:
        return f'Gmail временно не разрешил вход ({code}). Повторите попытку позже.'
    return f'Gmail отклонил вход (код {code}). Письмо не отправлено.'


@contextmanager
def gmail(settings):
    host, preferred, _, user, password, _ = settings
    context = ssl.create_default_context()
    errors = []
    for port in (preferred, 587 if preferred == 465 else 465):
        smtp = None
        stage = 'соединение'
        try:
            if port == 465:
                smtp = smtplib.SMTP_SSL(host, port, timeout=12, context=context)
            else:
                smtp = smtplib.SMTP(host, port, timeout=12)
                smtp.ehlo()
                smtp.starttls(context=context)
            smtp.ehlo()
            stage = 'вход'
            # One authentication mechanism avoids masking a rejection with a second attempt.
            if 'PLAIN' in smtp.esmtp_features.get('auth', '').upper().split():
                smtp.user, smtp.password = user, password
                smtp.auth('PLAIN', smtp.auth_plain)
            else:
                smtp.login(user, password)
        except (smtplib.SMTPResponseException, ssl.SSLCertVerificationError) as error:
            if smtp is not None:
                smtp.close()
            if isinstance(error, ssl.SSLCertVerificationError):
                raise MailConnectionError('Не удалось проверить сертификат Gmail. Проверьте дату и время компьютера.') from error
            raise
        except (OSError, smtplib.SMTPServerDisconnected, smtplib.SMTPNotSupportedError) as error:
            if smtp is not None:
                smtp.close()
            detail = 'истекло время ожидания' if isinstance(error, TimeoutError) else 'связь прервалась'
            errors.append(f'{port} ({stage}) — {detail}')
            continue
        # The alternate port is only allowed before the message is handed over.
        try:
            yield smtp
        finally:
            try:
                smtp.quit()
            except (smtplib.SMTPException, OSError):
                smtp.close()
        return
    raise MailConnectionError('Не удалось подключиться к Gmail. ' + '. '.join(errors) +
                              '. Проверьте интернет или попробуйте другую сеть. Правильность пароля не подтверждена.')


def hidden_input():
    if not sys.stdin.isatty():
        print('Для ввода пароля откройте файл запуска в отдельном окне.')
        return ''
    print('Введите пароль приложения Google. Пустой ввод и Enter пропустят настройку.')
    if os.name != 'nt':
        return clean_password(getpass('Скрытый ввод: '))
    import msvcrt
    chars = []
    while True:
        print(f'\rПароль: {"*" * len(chars)}  ({len(chars)}/16)   ', end='', flush=True)
        key = msvcrt.getwch()
        if key in ('\r', '\n'):
            print()
            return ''.join(chars)
        if key == '\x03':
            raise KeyboardInterrupt
        if key in ('\x00', '\xe0'):
            msvcrt.getwch()
        elif key == '\b':
            if chars:
                chars.pop()
        elif key.isprintable() and not key.isspace() and len(chars)<80:
            chars.append(key)


def setup_mail(interactive):
    settings = None
    source = '.env' if (ROOT/'.env').is_file() else 'Сайт.zip'
    try:
        settings = read_mail_settings(ROOT)
    except (ValueError, OSError, BadZipFile, RuntimeError):
        print(f'Настройки в {source} не удалось использовать.')
    if not settings:
        password = clean_password(os.getenv('PRAVO_SMTP_PASSWORD', ''))
        if password:
            settings = manual_mail_settings(password)
            source = 'переменная окружения'
    if not interactive:
        return settings
    print(f'Почта отправителя и получателя — {DEFAULT_SENDER}')
    print('Используйте 16-значный пароль приложения с https://myaccount.google.com/apppasswords')
    if settings:
        print(f'Настройки найдены ({source}).')
        if input('Enter — проверить их, 1 — ввести другой пароль на этот запуск: ').strip() == '1':
            settings = None
    while True:
        if not settings:
            password = hidden_input()
            if not password:
                print('Пароль не введён. Почта отключена.')
                return None
            settings = manual_mail_settings(password)
        password = settings[4]
        if len(password)!=16 or not password.isascii() or not password.isalnum():
            print(f'Получено символов без пробелов — {len(password)}. Ожидается 16 латинских букв или цифр. Вход не выполнялся.')
        else:
            print('Получено 16 символов. Проверяем вход в Gmail без отправки письма…',flush=True)
            try:
                with gmail(settings) as smtp:
                    port = smtp.sock.getpeername()[1]
                print(f'Вход в Gmail подтверждён (порт {port}). Письмо не отправлялось.')
                return settings[0], port, 'ssl' if port==465 else 'starttls', *settings[3:]
            except smtplib.SMTPAuthenticationError as error:
                print(auth_error(error))
            except MailConnectionError as error:
                print(error)
            except smtplib.SMTPResponseException as error:
                print(f'Сервер Gmail вернул код {error.smtp_code}. Вход не подтверждён.')
            except (OSError, smtplib.SMTPException):
                print('Ошибка подключения к Gmail. Вход не подтверждён.')
        if input('1 — ввести пароль ещё раз, Enter — продолжить без почты: ').strip()!='1':
            return None
        settings = None


def test_letter(settings):
    letter = EmailMessage()
    letter['From'] = settings[5]
    letter['To'] = DEFAULT_RECIPIENT
    letter['Subject'] = 'Проверка почты сайта юридических услуг'
    letter.set_content('Это тестовое письмо. Данные клиентов не отправлялись.')
    try:
        with gmail(settings) as smtp:
            if smtp.send_message(letter):
                print('Почтовый сервер отклонил адрес получателя.')
                return
        print('Gmail принял тестовое письмо. Проверьте «Входящие», «Вся почта» и «Спам».')
    except smtplib.SMTPAuthenticationError as error:
        print(auth_error(error))
    except MailConnectionError as error:
        print(error)
    except smtplib.SMTPResponseException as error:
        print(f'Gmail отклонил операцию (код {error.smtp_code}).')
    except (OSError, smtplib.SMTPException):
        print('Отправка не подтверждена. Перед повтором проверьте «Отправленные».')


def main():
    parser = argparse.ArgumentParser(description='Локальный сервер сайта юридических услуг')
    parser.add_argument('--open', action='store_true', help='открыть сайт в браузере')
    parser.add_argument('--ask-mail', action='store_true', help='настроить почту при запуске')
    parser.add_argument('--check-mail', action='store_true', help='проверить почту отдельно')
    args = parser.parse_args()
    settings = setup_mail(args.ask_mail or args.check_mail)
    if args.check_mail:
        if not settings:
            return
        if input(f'Отправить тестовое письмо на {DEFAULT_RECIPIENT}? 1 — да, Enter — нет: ').strip() == '1':
            test_letter(settings)
        if input('1 — открыть сайт с этим паролем, Enter — завершить проверку: ').strip() != '1':
            return
        args.open = True
    try:
        server = ThreadingHTTPServer(('127.0.0.1', 8000), Handler)
    except OSError as error:
        if error.errno not in {48, 98, 10048} and getattr(error, 'winerror', None) != 10048:
            raise
        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    with server:
        server.mail_settings = settings
        url = f'http://127.0.0.1:{server.server_port}/'
        print(f'Сайт: {url}', flush=True)
        if not settings:
            print('Режим просмотра. Для отправки перезапустите сервер с параметром --ask-mail.')
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
