import asyncio
import smtplib
import ssl
from email.message import EmailMessage

from app.config import get_settings


async def send_mail(recipient, subject, body):
    settings = get_settings()
    if not settings.smtp_host:
        return False, "Почта не настроена. Передайте ссылку сотруднику вручную."

    def send():
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = settings.smtp_from, recipient, subject
        message.set_content(body)
        client_type = smtplib.SMTP_SSL if settings.smtp_ssl else smtplib.SMTP
        with client_type(settings.smtp_host, settings.smtp_port, timeout=10) as client:
            if settings.smtp_starttls and not settings.smtp_ssl:
                client.starttls(context=ssl.create_default_context())
            if settings.smtp_username:
                client.login(settings.smtp_username, settings.smtp_password)
            client.send_message(message)

    try:
        await asyncio.to_thread(send)
        return True, "Письмо отправлено."
    except Exception:
        return (
            False,
            "Письмо не отправлено. Проверьте настройки почты; ссылка доступна для копирования.",
        )
