<?php
// Piped to PHP inside the scratch container. Never installed under the web root.
if (PHP_SAPI !== 'cli' || getenv('DOLIBARR_CLI_SCRATCH') !== '1') {
    exit(1);
}
require 'master.inc.php';
require_once DOL_DOCUMENT_ROOT.'/core/lib/admin.lib.php';

$modules = [
    'User', 'Api', 'Societe', 'Product', 'Service', 'Variants', 'Stock', 'ProductBatch',
    'Fournisseur', 'Facture', 'Commande', 'Propale', 'SupplierProposal', 'Banque',
    'Categorie', 'ECM', 'Accounting', 'Projet', 'Agenda', 'Ticket', 'Contrat', 'Expedition',
    'Reception', 'Ficheinter', 'ExpenseReport', 'Adherent', 'MultiCurrency',
    'KnowledgeManagement', 'Bom', 'Mrp',
];
foreach ($modules as $module) {
    $result = activateModule('mod'.$module);
    if (!empty($result['errors'])) {
        throw new RuntimeException("Cannot enable $module: ".implode(', ', $result['errors']));
    }
}

$admin = new User($db);
if ($admin->fetch(0, getenv('DOLI_ADMIN_LOGIN')) <= 0 || !$admin->admin) {
    throw new RuntimeException('Scratch admin missing');
}
if (empty($admin->api_key)) {
    $admin->api_key = bin2hex(random_bytes(24));
    $encrypted = dolEncrypt($admin->api_key, '', '', 'dolibarr');
    if (!$db->query("UPDATE ".MAIN_DB_PREFIX."user SET api_key = '".$db->escape($encrypted)."' WHERE rowid = ".(int) $admin->id)) {
        throw new RuntimeException('Cannot initialize scratch API key');
    }
}
echo json_encode(['id' => (int) $admin->id, 'key' => $admin->api_key]);
