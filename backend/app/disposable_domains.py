"""Disposable / throwaway email domains rejected at verification.

Not exhaustive (no list is) — covers the common free temp-mail services that make
fresh inboxes trivial. Matched on the registrable domain and any subdomain.
"""
DISPOSABLE_DOMAINS = {
    # mailinator family
    "mailinator.com", "mailinator.net", "mailinator2.com",
    # yopmail family (user-requested)
    "yopmail.com", "yopmail.net", "yopmail.fr", "cool.fr.nf", "jetable.fr.nf",
    # temp-mail / 10minute family
    "temp-mail.org", "tempmail.com", "tempmail.net", "tempr.email", "tempmailo.com",
    "10minutemail.com", "10minutemail.net", "20minutemail.com",
    "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "guerrillamail.biz",
    "sharklasers.com", "grr.la", "guerrillamailblock.com",
    # throwaway / forwarding
    "throwawaymail.com", "getnada.com", "nada.email", "dispostable.com",
    "maildrop.cc", "mailnesia.com", "trashmail.com", "trashmail.net", "mailcatch.com",
    "fakeinbox.com", "fakemailgenerator.com", "emailondeck.com", "spamgourmet.com",
    "mohmal.com", "moakt.com", "tmpmail.org", "tmpmail.net", "burnermail.io",
    "mailpoof.com", "mintemail.com", "spam4.me", "trbvm.com", "byom.de",
    "discard.email", "discardmail.com", "mailde.de", "mailde.info",
    "tmail.ws", "tmails.net", "10mail.org", "33mail.com", "anonbox.net",
    "einrot.com", "fakemail.net", "harakirimail.com", "incognitomail.org",
    "koszmail.pl", "luxusmail.org", "maileater.com", "mailexpire.com",
    "mailforspam.com", "mailmoat.com", "mailnull.com", "mytrashmail.com",
    "no-spam.ws", "objectmail.com", "proxymail.eu", "rcpt.at", "spamspot.com",
    "spam.la", "tempinbox.com", "wegwerfmail.de", "wegwerfmail.net", "yepmail.cc",
}


def is_disposable(email: str) -> bool:
    domain = email.rsplit("@", 1)[-1].strip().lower()
    if domain in DISPOSABLE_DOMAINS:
        return True
    # also catch subdomains of a blocked registrable domain (e.g. a.b.yopmail.com)
    parts = domain.split(".")
    for i in range(len(parts) - 1):
        if ".".join(parts[i:]) in DISPOSABLE_DOMAINS:
            return True
    return False
