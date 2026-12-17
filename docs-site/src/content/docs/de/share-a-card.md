---
source:
  start:
    "1e3c8adbe8b641eb"
  "#share-a-card":
    "3a25002ff4a71dab"
  "#after-you-share":
    "525caa733147e387"
  "#free-links":
    "f0e2ca74a5aec849"
  "#sealed-so-we-cannot-read-it":
    "2d608dd67a1b25da"
title: Eine Karte als Link teilen
description: Schick eine Karte an wen du willst, als Webseite, die man lesen, auf der man abstimmen und Notizen hinterlassen kann, und beende den Link, wenn du fertig bist.
---

Du kannst eine Karte als Link teilen.
Wer den Link hat, sieht die Karte auf einer Webseite, so gezeichnet, wie Infinitary sie zeichnet, auf einem Computer oder einem Telefon.
Man kann über ihre Optionen und Schaltflächen abstimmen und Notizen zu ihren Wörtern und Bildern hinterlassen, live mit allen anderen, die den Link haben.
Es gibt keine Konten und keine Berechtigungen: Der Link ist der Zugang.

## Eine Karte teilen {#share-a-card}

Öffne das Menü **⋯** der Karte in ihrer oberen Ecke und wähle **Teilen …**.
Oder öffne die Befehlssuche mit ⌘K (Ctrl+K unter Linux und Windows) und wähle **Karte als Link teilen**.
Das Teilen-Fenster öffnet sich.
Nichts verlässt deinen Computer, bevor du auf **Link erstellen** drückst.

Das Fenster zeigt die Seite, die andere sehen werden, und was du ändern kannst, bevor sie hinausgeht:

- **Auszublendende Wörter**: Markiere Wörter auf der Seite und drück **Markierte Wörter ausblenden**, oder gib sie ein. Sie werden überall ausgeblendet, wo sie vorkommen.
- **Gefundene private Angaben**: Dateipfade, die Namen deiner Computer, E-Mail-Adressen und Netzwerkadressen sind ausgeblendet, bis du sie zeigst. Schlüssel und Tokens werden nie gezeigt.
- **Bilder**: Text in einem Bild wird nicht gefunden, lass also ein Bild weg, das etwas Privates zeigt. Bilder verlieren ihre versteckten Metadaten, etwa wo sie aufgenommen wurden.
- **Dein Name auf der Seite**: optional. Niemand prüft ihn.
- **Link gilt**: wie viele Tage der Link offen bleibt.

Manches geht nie hinaus: der Verlauf der Karte, ihre früheren Versionen, die Aufgabe, Projekt und Modell sowie deine Antwort.
Angehängte Dateien bleiben auf deinem Computer, und die Seite nennt nur ihre Namen.
Eine Karte, die eigene Skripte ausführt, zeigt im Web nur eine Warnseite, und das Fenster sagt das, bevor du den Link erstellst.

Karten, die sich anmelden, bezahlen, ein Geheimnis öffnen oder um deine Zustimmung bitten, lassen sich nicht teilen, ebenso wenig Karten, die Infinitary selbst stellt.

## Nachdem du geteilt hast {#after-you-share}

Drück **Link kopieren** und schick den Link, wie du willst.

- **Link aktualisieren** sendet die aktuelle Version der Karte, wenn sie sich geändert hat, seit du sie geteilt hast. Die Seite sagt, dass sie aktualisiert wurde.
- **Link beenden** löscht die Karte, ihre Stimmen und ihre Notizen aus dem Web.
- **Meine Entscheidung zeigen**: Wenn du die Karte beantwortest, endet die Abstimmung, und die Seite sagt nur, dass du entschieden hast. Schalte das ein, um auch zu zeigen, was du gewählt hast. Einmal gezeigt, bleibt es sichtbar.

Einstellungen → **Allgemein** listet jeden offenen Link unter **Kartenlinks** unterhalb von **Teilen** auf, wo du jeden kopieren oder beenden kannst.
**Infinitary zurücksetzen** beendet zuerst jeden offenen Link, und **Aufgabendaten endgültig löschen** beendet die Links der Karten, die es entfernt.

## Kostenlose Links {#free-links}

Teilen ist vorerst kostenlos, in Grenzen: bis zu 10 offene Links, jeder gilt bis zu 30 Tage.
In deiner ersten Woche des Teilens liegt die Grenze bei 3 Links mit bis zu 7 Tagen; das Teilen-Fenster sagt, wann sie wächst.

## So versiegelt, dass wir sie nicht lesen können {#sealed-so-we-cannot-read-it}

Die Karte wird auf deinem Computer mit einem Schlüssel versiegelt, der Teil des Links ist, nach dem `#`.
Browser senden diesen Teil nie, also behält der Teilen-Dienst nur, was er nicht öffnen kann.
Siehe [Was deinen Computer verlässt](/de/what-leaves-your-computer/#a-card-you-share-as-a-link).

Eine Organisation kann das Teilen mit `disableCardSharing` ausschalten; siehe [Infinitary in deiner Organisation verwalten](/de/manage-in-your-organization/).
