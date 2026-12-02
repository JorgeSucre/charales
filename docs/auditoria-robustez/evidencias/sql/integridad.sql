-- Auditoría de robustez · comprobaciones de integridad de SÓLO LECTURA (ningún INSERT/UPDATE/DELETE/DDL).
-- Cada consulta devuelve «chequeo · filas»: 0 = consistente. Se ejecuta con SET SESSION TRANSACTION READ ONLY.
SET SESSION TRANSACTION READ ONLY;
START TRANSACTION;

-- Neto de cada cargo = monto original menos ajustes de descuentos/becas; aplicado = pagos vigentes (APLICADO).

SELECT 'I01 cargo con más aplicado que su neto (sobrepago)' AS chequeo, COUNT(*) AS filas FROM (
  SELECT c.id, c.monto_original - COALESCE((SELECT SUM(d.monto_ajuste) FROM descuentos d WHERE d.cargo_id = c.id), 0) AS neto,
         COALESCE((SELECT SUM(pa.importe_aplicado) FROM pago_aplicacion pa JOIN pagos p ON p.id = pa.pago_id
                    WHERE pa.cargo_id = c.id AND p.estado = 'APLICADO'), 0) AS aplicado
    FROM cargos c) x WHERE aplicado > neto
UNION ALL
SELECT 'I02 cargo PAGADO con saldo pendiente', COUNT(*) FROM (
  SELECT c.id, c.estado, c.monto_original - COALESCE((SELECT SUM(d.monto_ajuste) FROM descuentos d WHERE d.cargo_id = c.id), 0) AS neto,
         COALESCE((SELECT SUM(pa.importe_aplicado) FROM pago_aplicacion pa JOIN pagos p ON p.id = pa.pago_id
                    WHERE pa.cargo_id = c.id AND p.estado = 'APLICADO'), 0) AS aplicado
    FROM cargos c) x WHERE estado = 'PAGADO' AND aplicado < neto
UNION ALL
SELECT 'I03 cargo PENDIENTE/VENCIDO con pagos aplicados', COUNT(*) FROM cargos c
 WHERE c.estado IN ('PENDIENTE') AND EXISTS (SELECT 1 FROM pago_aplicacion pa JOIN pagos p ON p.id = pa.pago_id WHERE pa.cargo_id = c.id AND p.estado = 'APLICADO')
UNION ALL
SELECT 'I04 cargo PARCIAL sin pagos aplicados', COUNT(*) FROM cargos c
 WHERE c.estado = 'PARCIAL' AND NOT EXISTS (SELECT 1 FROM pago_aplicacion pa JOIN pagos p ON p.id = pa.pago_id WHERE pa.cargo_id = c.id AND p.estado = 'APLICADO')
UNION ALL
SELECT 'I05 cargo CANCELADO con pagos aplicados', COUNT(*) FROM cargos c
 WHERE c.estado = 'CANCELADO' AND EXISTS (SELECT 1 FROM pago_aplicacion pa JOIN pagos p ON p.id = pa.pago_id WHERE pa.cargo_id = c.id AND p.estado = 'APLICADO')
UNION ALL
SELECT 'I06 pago APLICADO cuyo importe no coincide con sus aplicaciones', COUNT(*) FROM pagos p
 WHERE p.estado = 'APLICADO' AND p.importe <> COALESCE((SELECT SUM(pa.importe_aplicado) FROM pago_aplicacion pa WHERE pa.pago_id = p.id), 0)
UNION ALL
SELECT 'I07 inscripción CANCELADA con su cargo INS- vivo', COUNT(*) FROM inscripciones i
  JOIN cargos c ON c.referencia = CONCAT('INS-', i.id)
 WHERE i.estatus = 'CANCELADA' AND c.estado NOT IN ('CANCELADO', 'PAGADO')
UNION ALL
SELECT 'I08 pedido de uniforme vivo con cargo CANCELADO', COUNT(*) FROM pedidos_uniforme pu JOIN cargos c ON c.id = pu.cargo_id
 WHERE pu.estado <> 'CANCELADO' AND c.estado = 'CANCELADO'
UNION ALL
SELECT 'I09 jugador con más de una categoría vigente', COUNT(*) FROM (
  SELECT jugador_id FROM jugador_categoria WHERE fecha_fin IS NULL GROUP BY jugador_id HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'I10 categoría con más vigentes que su cupo (sin excepción registrada)', COUNT(*) FROM (
  SELECT cat.id FROM categorias cat JOIN jugador_categoria jc ON jc.categoria_id = cat.id AND jc.fecha_fin IS NULL
   WHERE cat.cupo_maximo IS NOT NULL GROUP BY cat.id, cat.cupo_maximo HAVING COUNT(*) > cat.cupo_maximo) x
UNION ALL
SELECT 'I11 sesión abierta de una cuenta inactiva', COUNT(*) FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
 WHERE s.cerrada_en IS NULL AND NOT u.activo AND s.expira_en > NOW()
UNION ALL
SELECT 'I12 enlace de acceso sin usar de una cuenta inactiva', COUNT(*) FROM tokens_recuperacion t JOIN usuarios u ON u.id = t.usuario_id
 WHERE t.usado_en IS NULL AND t.expira_en > NOW() AND NOT u.activo
UNION ALL
SELECT 'D01 tutores duplicados (mismo nombre completo y teléfono)', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM tutores GROUP BY nombre, apellido_paterno, COALESCE(apellido_materno, ''), COALESCE(telefono, '') HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'D02 avisos duplicados (mismo título y mensaje)', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM avisos GROUP BY titulo, mensaje HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'D03 cargos sin periodo duplicados (jugador, concepto, monto, fecha y referencia)', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM cargos WHERE periodo IS NULL AND estado <> 'CANCELADO'
   GROUP BY jugador_id, concepto_id, monto_original, fecha_cargo, COALESCE(referencia, '') HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'D04 pagos vigentes con la misma referencia', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM pagos WHERE referencia IS NOT NULL AND estado = 'APLICADO' GROUP BY referencia HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'D05 jugadores con mismo nombre y fecha de nacimiento', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM jugadores GROUP BY nombre, apellido_paterno, COALESCE(apellido_materno, ''), fecha_nacimiento HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'D06 sesiones de entrenamiento duplicadas (categoría, fecha y hora)', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM sesiones_entrenamiento GROUP BY categoria_id, fecha, hora_inicio HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'D07 partidos duplicados (competencia-categoría, rival, fecha y hora)', COALESCE(SUM(n - 1), 0) FROM (
  SELECT COUNT(*) n FROM partidos GROUP BY competencia_categoria_id, rival_id, fecha, hora HAVING COUNT(*) > 1) x
UNION ALL
SELECT 'V01 version_datos presente', (SELECT COUNT(*) FROM version_datos WHERE id = 1);

ROLLBACK;
