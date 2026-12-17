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
title: Compartir una tarjeta como enlace
description: Envía una tarjeta a quien quieras como una página web que puede leer, en la que puede votar y dejar notas, y termina el enlace cuando acabes.
---

Puedes compartir una tarjeta como enlace.
Quien tenga el enlace ve la tarjeta en una página web, dibujada como la dibuja Infinitary, en una computadora o un teléfono.
Puede votar sus opciones y botones y dejar notas sobre sus palabras e imágenes, en vivo con todos los demás que tienen el enlace.
No hay cuentas ni permisos: el enlace es el acceso.

## Compartir una tarjeta {#share-a-card}

Abre el menú **⋯** de la tarjeta, en su esquina superior, y elige **Compartir…**.
O abre la búsqueda de comandos con ⌘K (Ctrl+K en Linux y Windows) y elige **Compartir tarjeta como enlace**.
Se abre el panel para compartir.
Nada sale de tu computadora hasta que presionas **Crear enlace**.

El panel muestra la página que verán los demás, y lo que puedes cambiar antes de que salga:

- **Palabras que ocultar**: selecciona palabras en la página y presiona **Ocultar palabras seleccionadas**, o escríbelas. Se ocultan en todos los lugares donde aparecen.
- **Datos privados encontrados**: las rutas de archivo, los nombres de tus computadoras, las direcciones de correo electrónico y las direcciones de red quedan ocultos hasta que los muestres. Las claves y los tokens nunca se muestran.
- **Imágenes**: el texto dentro de una imagen no se detecta, así que excluye una imagen que muestre algo privado. Las imágenes pierden sus metadatos ocultos, como dónde se tomaron.
- **Tu nombre en la página**: opcional. Nadie lo comprueba.
- **Duración del enlace**: cuántos días sigue abierto el enlace.

Algunas cosas nunca salen: el hilo de la tarjeta, sus versiones anteriores, la tarea, el proyecto y el modelo, y tu respuesta.
Los archivos adjuntos se quedan en tu computadora, y la página solo muestra su nombre.
Una tarjeta que ejecuta scripts propios solo muestra una página de aviso en la web, y el panel lo dice antes de que crees el enlace.

Las tarjetas que inician sesión, pagan, abren un secreto o piden tu consentimiento no se pueden compartir, ni tampoco las tarjetas que plantea el propio Infinitary.

## Después de compartir {#after-you-share}

Presiona **Copiar enlace** y envía el enlace como quieras.

- **Actualizar enlace** envía la versión actual de la tarjeta, cuando cambió después de que la compartiste. La página dice que se actualizó.
- **Terminar enlace** borra de la web la tarjeta, sus votos y sus notas.
- **Mostrar lo que decida**: cuando respondes la tarjeta, la votación se cierra y la página solo dice que decidiste. Activa esto para mostrar también lo que elegiste. Una vez mostrado, sigue visible.

Configuración → **General** lista cada enlace abierto en **Enlaces de tarjetas**, debajo de **Compartir**, donde puedes copiar o terminar cada uno.
**Restablecer Infinitary** termina primero cada enlace abierto, y **Eliminar los datos de las tareas** termina los enlaces de las tarjetas que quita.

## Enlaces gratuitos {#free-links}

Compartir es gratis por ahora, con límites: hasta 10 enlaces abiertos, cada uno de hasta 30 días.
En tu primera semana compartiendo, el límite es de 3 enlaces de hasta 7 días; el panel para compartir dice cuándo crece.

## Sellada para que no podamos leerla {#sealed-so-we-cannot-read-it}

La tarjeta se sella en tu computadora con una clave que forma parte del enlace, después del `#`.
Los navegadores nunca envían esa parte, así que el servicio para compartir solo guarda lo que no puede abrir.
Consulta [Lo que sale de tu computadora](/es/what-leaves-your-computer/#a-card-you-share-as-a-link).

Una organización puede desactivar la función de compartir con `disableCardSharing`; consulta [Administrar Infinitary en tu organización](/es/manage-in-your-organization/).
